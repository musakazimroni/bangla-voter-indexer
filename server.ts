import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  initDatabase,
  ensureDatabaseReady,
  getAllDocuments,
  getDocumentById,
  findDocumentByHash,
  saveDocument,
  upsertDriveSource,
  getDriveSourceByDocumentId,
  deleteDocument,
  getIndexStats,
  db,
  DbDocument,
  DbVoter,
  syncDatabase,
  isPersistentDatabaseConfigured
} from './server/db.ts';
import { searchVoters, getRelatedFamilyRecords, SearchParams } from './server/searchEngine.ts';
import {
  processPdfDocument,
  calculateFileHash,
  pauseProcessing,
  resumeProcessing
} from './server/pdfProcessor.ts';
import { seedSampleVoterData } from './server/sampleData.ts';
import {
  getDriveSyncStatus,
  syncGoogleDriveFolders,
  streamDriveFile
} from './server/googleDriveSync.ts';

const PORT = 3000;
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const safeExt = path.extname(originalname) || '.pdf';
    const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    cb(null, `${path.basename(originalname, safeExt)}_${uniqueSuffix}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('শুধুমাত্র PDF ফাইল আপলোড করা যাবে।'));
    }
  }
});

/**
 * Production-safe startup order:
 * 1. Restore/sync the persistent replica when possible.
 * 2. ALWAYS initialize the local schema.
 * 3. Verify every required table exists locally.
 * 4. Do NOT run another sync before the first write; that can replace or
 *    invalidate a freshly-created local schema on an empty/new replica.
 * 5. Sample data is opt-in only.
 * 6. Sync after optional seed/write operations so local changes can be
 *    persisted to Turso.
 */
// Startup tolerance: when the remote database is temporarily unreadable
// (for example, Turso has blocked reads after the monthly read limit was
// reached), the server must still start and serve HTTP in a degraded mode
// instead of crash-looping. In degraded mode /api/health keeps answering,
// the homepage loads, and database-backed API routes return 503 until the
// database is readable again. A restart after the provider block lifts
// restores full function with no code change.
let databaseDegraded = false;
let databaseDegradedReason: string | null = null;

async function initializeDatabaseForStartup() {
  // Create the schema locally BEFORE the first replica sync. This matters when
  // the Turso database is new/empty: the schema must become part of the
  // persistent database, not remain only in Render's disposable filesystem.
  initDatabase();

  await syncDatabase().catch((err) => {
    console.warn('Persistent database initial sync unavailable:', err);
  });

  // Re-assert in case the initial sync reconciled an older/empty remote state.
  initDatabase();

  const requiredTables = ['documents', 'drive_sources', 'voters', 'pages', 'voters_fts'];
  const missingTables = requiredTables.filter((table) => {
    const row = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get(table) as { name?: string } | undefined;
    return row?.name !== table;
  });

  if (missingTables.length > 0) {
    throw new Error(
      `Database schema initialization failed. Missing tables: ${missingTables.join(', ')}`
    );
  }

  // Push the verified schema (and any schema-only local changes) back to Turso.
  await syncDatabase().catch((err) => {
    console.warn('Persistent database schema sync unavailable:', err);
  });

  // Final local assertion after the push.
  initDatabase();

  console.log('Database schema verified and persisted before application startup.');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  try {
    await initializeDatabaseForStartup();
    console.log('[startup] Database bootstrap complete; starting API server only after schema verification.');
  } catch (err: any) {
    // Do NOT let a database outage kill the process: log it clearly and
    // continue starting the HTTP server in degraded mode.
    databaseDegraded = true;
    databaseDegradedReason = err?.message || String(err);
    console.error(
      '[startup] Database initialization failed; starting in DEGRADED mode. ' +
        'The homepage and /api/health will respond, but database-backed API ' +
        'routes will return 503 until the database is readable again. Cause:',
      err
    );
  }

  // Never let an API request reach the SQLite/libSQL layer while an embedded
  // replica sync is replacing/reconciling its local state.
  app.use('/api', async (req, res, next) => {
    // Health checks must always answer, even while the database is down.
    if (req.path === '/health') return next();
    try {
      await ensureDatabaseReady();
      if (databaseDegraded) {
        databaseDegraded = false;
        databaseDegradedReason = null;
        console.log('[startup] Database is reachable again; leaving degraded mode.');
      }
      next();
    } catch (err: any) {
      console.error('Database readiness error:', err);
      res.status(503).json({
        error: databaseDegraded
          ? 'Database is temporarily unavailable. Please retry later.'
          : 'Database is temporarily synchronizing. Please retry shortly.'
      });
    }
  });

  // Sample data is intentionally disabled in production unless explicitly
  // requested with ENABLE_SAMPLE_DATA=true.
  if (process.env.ENABLE_SAMPLE_DATA === 'true' && !databaseDegraded) {
    await seedSampleVoterData().catch((err) => {
      console.warn('Sample data seeding failed:', err);
    });
    await syncDatabase().catch((err) => {
      console.warn('Persistent database sync after sample seed unavailable:', err);
    });
  } else {
    console.log('Sample data seeding is disabled (set ENABLE_SAMPLE_DATA=true to enable).');
  }

  // Optional password gate: when SITE_PASSWORD is set in the environment,
  // every page and API route requires HTTP Basic Auth. This is a personal
  // site holding voter data, so it must not stay publicly open once shared.
  const sitePassword = process.env.SITE_PASSWORD || '';
  if (sitePassword) {
    const siteUser = process.env.SITE_USER || 'admin';
    app.use((req, res, next) => {
      if (req.path === '/api/health') return next();
      const header = req.headers.authorization || '';
      const [scheme, encoded] = header.split(' ');
      if (scheme === 'Basic' && encoded) {
        const decoded = Buffer.from(encoded, 'base64').toString('utf8');
        const sep = decoded.indexOf(':');
        if (sep !== -1 && decoded.slice(0, sep) === siteUser && decoded.slice(sep + 1) === sitePassword) {
          return next();
        }
      }
      res.set('WWW-Authenticate', 'Basic realm="Voter Search"');
      return res.status(401).send('Login required');
    });
    console.log('SITE_PASSWORD is set: password gate enabled.');
  }

  app.get('/api/health', (req, res) => {
    if (databaseDegraded) {
      return res.json({
        status: 'degraded',
        database: 'unavailable',
        reason: databaseDegradedReason,
        time: new Date().toISOString(),
        persistentDatabase: isPersistentDatabaseConfigured()
      });
    }
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      persistentDatabase: isPersistentDatabaseConfigured()
    });
  });

  app.get('/api/stats', (req, res) => {
    try {
      res.json(getIndexStats());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/drive/status', (req, res) => {
    res.json(getDriveSyncStatus());
  });

  app.post('/api/drive/sync', (req, res) => {
    try {
      const status = getDriveSyncStatus();
      if (status.running) {
        return res.status(202).json({
          configured: status.configured,
          running: true,
          message: 'Google Drive সিংক ইতিমধ্যে চলছে।',
          ...status
        });
      }

      // Start indexing in the background so the HTTP request returns
      // immediately instead of waiting for PDF download/OCR and hitting
      // Render/proxy request timeouts.
      void syncGoogleDriveFolders().catch((err) => {
        console.error('Background Google Drive sync failed:', err);
      });

      return res.status(202).json({
        configured: status.configured,
        running: true,
        message: 'Google Drive সিংক শুরু হয়েছে। এই পেজে অগ্রগতি দেখা যাবে।'
      });
    } catch (err: any) {
      console.error('Drive sync start error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/documents', (req, res) => {
    try {
      const docs = getAllDocuments();
      const documents = docs.map((doc) => ({
        id: doc.id,
        filename: doc.filename,
        originalName: doc.original_name,
        filePath: doc.file_path,
        fileHash: doc.file_hash,
        fileSize: Number(doc.file_size || 0),
        pageCount: Number(doc.page_count || 0),
        processedPages: Number(doc.processed_pages || 0),
        status: doc.status,
        ocrStatus: doc.ocr_status,
        totalRecords: Number(doc.total_records || 0),
        district: doc.district || '',
        upazila: doc.upazila || '',
        unionName: doc.union_name || '',
        ward: doc.ward || '',
        voterArea: doc.voter_area || '',
        voterAreaCode: doc.voter_area_code || '',
        errorMessage: doc.error_message || '',
        createdAt: doc.created_at,
        updatedAt: doc.updated_at
      }));
      res.json(documents);
    } catch (err: any) {
      console.error('Document Library API error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/documents/upload', upload.array('files', 50), async (req, res) => {
    try {
      const files = req.files as Express.Multer.File[];
      if (!files || files.length === 0) {
        return res.status(400).json({ error: 'কোনো PDF ফাইল নির্বাচন করা হয়নি।' });
      }

      const uploadResults: {
        file: string;
        documentId?: string;
        isDuplicate?: boolean;
        message?: string;
      }[] = [];

      for (const file of files) {
        const decodedOriginalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const fileHash = await calculateFileHash(file.path);
        const existingDoc = findDocumentByHash(fileHash);

        if (existingDoc) {
          const dupDriveFileId = (req.body?.driveFileId as string) || '';
          if (dupDriveFileId && !getDriveSourceByDocumentId(existingDoc.id)) {
            try {
              upsertDriveSource({
                drive_file_id: dupDriveFileId,
                source_type: 'worker_upload',
                folder_id: (req.body?.driveFolderId as string) || '',
                file_name: decodedOriginalName,
                modified_time: '',
                file_size: file.size,
                resource_key: (req.body?.resourceKey as string) || '',
                document_id: existingDoc.id,
                status: 'indexed',
                error_message: '',
                updated_at: new Date().toISOString()
              });
            } catch (e) {
              console.error('drive source register (duplicate) failed:', e);
            }
          }
          try { fs.unlinkSync(file.path); } catch {}
          uploadResults.push({
            file: decodedOriginalName,
            documentId: existingDoc.id,
            isDuplicate: true,
            message: 'এই PDF ফাইলটি আগে থেকেই ইনডেক্স করা আছে।'
          });
          continue;
        }

        const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const newDoc: DbDocument = {
          id: docId,
          filename: file.filename,
          original_name: decodedOriginalName,
          file_path: file.path,
          file_hash: fileHash,
          file_size: file.size,
          page_count: 0,
          processed_pages: 0,
          status: 'pending',
          ocr_status: 'in_progress',
          total_records: 0,
          district: '',
          upazila: '',
          union_name: '',
          ward: '',
          voter_area: '',
          voter_area_code: '',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };

        saveDocument(newDoc);
        const newDriveFileId = (req.body?.driveFileId as string) || '';
        if (newDriveFileId) {
          try {
            upsertDriveSource({
              drive_file_id: newDriveFileId,
              source_type: 'worker_upload',
              folder_id: (req.body?.driveFolderId as string) || '',
              file_name: decodedOriginalName,
              modified_time: '',
              file_size: file.size,
              resource_key: (req.body?.resourceKey as string) || '',
              document_id: docId,
              status: 'indexed',
              error_message: '',
              updated_at: new Date().toISOString()
            });
          } catch (e) {
            console.error('drive source register (new) failed:', e);
          }
        }
        await syncDatabase().catch((err) => {
          console.warn('Persistent database sync after upload metadata save unavailable:', err);
        });

        processPdfDocument(docId).catch((err) => {
          console.error(`Background indexing error on ${docId}:`, err);
        });

        uploadResults.push({
          file: decodedOriginalName,
          documentId: docId,
          isDuplicate: false,
          message: 'সফলভাবে আপলোড হয়েছে এবং ইনডেক্সিং শুরু হয়েছে।'
        });
      }

      res.json({ results: uploadResults });
    } catch (err: any) {
      console.error('Upload handler error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/documents/:id/reindex', async (req, res) => {
    try {
      const { id } = req.params;
      const doc = getDocumentById(id);
      if (!doc) return res.status(404).json({ error: 'ডকুমেন্ট পাওয়া যায়নি।' });

      db.prepare('DELETE FROM voters WHERE document_id = ?').run(id);
      db.prepare('DELETE FROM voters_fts WHERE voter_id LIKE ?').run(`${id}%`);
      db.prepare('DELETE FROM pages WHERE document_id = ?').run(id);

      processPdfDocument(id).catch(console.error);
      res.json({ success: true, message: 'পুনরায় ইনডেক্সিং শুরু হয়েছে।' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/documents/:id/pause', (req, res) => {
    res.json({ success: pauseProcessing(req.params.id) });
  });

  app.post('/api/documents/:id/resume', (req, res) => {
    res.json({ success: resumeProcessing(req.params.id) });
  });

  app.delete('/api/documents/:id', (req, res) => {
    try {
      const deleted = deleteDocument(req.params.id);
      if (!deleted) return res.status(404).json({ error: 'ডকুমেন্ট পাওয়া যায়নি।' });
      res.json({ success: true, message: 'ডকুমেন্ট ও সংশ্লিষ্ট সকল ভোটার রেকর্ড মুছে ফেলা হয়েছে।' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/documents/:id/pdf', async (req, res) => {
    try {
      const doc = getDocumentById(req.params.id);
      if (!doc) return res.status(404).json({ error: 'PDF ফাইল পাওয়া যায়নি।' });

      if (!fs.existsSync(doc.file_path)) {
        const { getDriveSourceByDocumentId } = await import('./server/db.ts');
        const source = getDriveSourceByDocumentId(req.params.id);
        if (!source) return res.status(404).json({ error: 'PDF ফাইলের উৎস পাওয়া যায়নি।' });
        await streamDriveFile(source.drive_file_id, source.resource_key, res);
        return;
      }

      const stat = fs.statSync(doc.file_path);
      const total = stat.size;

      if (req.headers.range) {
        const parts = req.headers.range.replace(/bytes=/, '').split('-');
        const startByte = parseInt(parts[0], 10);
        const endByte = parts[1] ? parseInt(parts[1], 10) : total - 1;
        const chunksize = endByte - startByte + 1;
        const file = fs.createReadStream(doc.file_path, { start: startByte, end: endByte });

        res.writeHead(206, {
          'Content-Range': `bytes ${startByte}-${endByte}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunksize,
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${encodeURIComponent(doc.original_name)}"`
        });
        file.pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': total,
          'Content-Type': 'application/pdf',
          'Accept-Ranges': 'bytes',
          'Content-Disposition': `inline; filename="${encodeURIComponent(doc.original_name)}"`
        });
        fs.createReadStream(doc.file_path).pipe(res);
      }
    } catch (err: any) {
      console.error('PDF streaming error:', err);
      if (!res.headersSent) res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/search', (req, res) => {
    try {
      const params: SearchParams = {
        name: req.query.name as string,
        fatherName: req.query.fatherName as string,
        motherName: req.query.motherName as string,
        dateOfBirth: req.query.dateOfBirth as string,
        voterNumber: req.query.voterNumber as string,
        query: req.query.query as string,
        district: req.query.district as string,
        gender: req.query.gender as string,
        upazila: req.query.upazila as string,
        union: (req.query.union || req.query.unionName) as string,
        village: (req.query.village || req.query.voterArea) as string,
        searchMode: (req.query.searchMode as 'exact' | 'partial' | 'fuzzy') || 'partial',
        page: req.query.page ? parseInt(req.query.page as string, 10) : 1,
        limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 20,
        documentId: req.query.documentId as string
      };
      res.json(searchVoters(params));
    } catch (err: any) {
      console.error('Search API error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Area browse: step-by-step district -> upazila -> union -> village lists
  // with voter counts, optionally split by gender (male/female Drive lists).
  app.get('/api/browse', (req, res) => {
    try {
      const district = ((req.query.district as string) || '').trim();
      const upazila = ((req.query.upazila as string) || '').trim();
      const union = ((req.query.union || req.query.unionName) as string || '').trim();
      const gender = ((req.query.gender as string) || '').trim();
      // Gender comes from the source list filename (male/female EC PDFs),
      // which every record carries — works for uploads and Drive docs alike.
      const gPattern = gender === 'পুরুষ' || gender.toLowerCase() === 'male'
        ? '%_male_%'
        : gender === 'মহিলা' || gender.toLowerCase() === 'female'
          ? '%_female_%'
          : '';
      const genderWhere = gPattern ? 'AND v.pdf_file_name LIKE ?' : '';
      const tail: string[] = gPattern ? [gPattern] : [];

      let level = 'districts';
      let rows: unknown[] = [];
      if (!district) {
        rows = db.prepare(`
          SELECT v.district AS name, COUNT(*) AS count
          FROM voters v
          WHERE v.district <> '' ${genderWhere}
          GROUP BY v.district ORDER BY count DESC
        `).all(...tail);
      } else if (!upazila) {
        level = 'upazilas';
        rows = db.prepare(`
          SELECT v.upazila AS name, COUNT(*) AS count
          FROM voters v
          WHERE v.district = ? AND v.upazila <> '' ${genderWhere}
          GROUP BY v.upazila ORDER BY count DESC
        `).all(district, ...tail);
      } else if (!union) {
        level = 'unions';
        rows = db.prepare(`
          SELECT v.union_name AS name, COUNT(*) AS count
          FROM voters v
          WHERE v.district = ? AND v.upazila = ? AND v.union_name <> '' ${genderWhere}
          GROUP BY v.union_name ORDER BY count DESC
        `).all(district, upazila, ...tail);
      } else {
        level = 'villages';
        rows = db.prepare(`
          SELECT v.voter_area AS name, v.ward AS ward, COUNT(*) AS count
          FROM voters v
          WHERE v.district = ? AND v.upazila = ? AND v.union_name = ? AND v.voter_area <> '' ${genderWhere}
          GROUP BY v.voter_area, v.ward ORDER BY count DESC
        `).all(district, upazila, union, ...tail);
      }
      res.json({ level, district, upazila, union, gender, items: rows });
    } catch (err: any) {
      console.error('Browse API error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/related-family', (req, res) => {
    try {
      const fatherName = req.query.fatherName as string;
      const motherName = req.query.motherName as string;
      const excludeId = req.query.excludeId as string;
      if (!fatherName || !motherName) {
        return res.status(400).json({ error: 'পিতা ও মাতার নাম আবশ্যক।' });
      }
      const related = getRelatedFamilyRecords(fatherName, motherName, excludeId);
      res.json({ results: related, count: related.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/export/csv', (req, res) => {
    try {
      const params: SearchParams = {
        name: req.query.name as string,
        fatherName: req.query.fatherName as string,
        motherName: req.query.motherName as string,
        dateOfBirth: req.query.dateOfBirth as string,
        voterNumber: req.query.voterNumber as string,
        query: req.query.query as string,
        district: req.query.district as string,
        gender: req.query.gender as string,
        upazila: req.query.upazila as string,
        union: (req.query.union || req.query.unionName) as string,
        village: (req.query.village || req.query.voterArea) as string,
        searchMode: (req.query.searchMode as 'exact' | 'partial' | 'fuzzy') || 'partial',
        page: 1,
        limit: 10000
      };

      const { results } = searchVoters(params);
      const headers = ['নাম', 'ভোটার নং', 'পিতার নাম', 'মাতার নাম', 'জন্মতারিখ', 'ঠিকানা', 'ফাইলের নাম', 'পৃষ্ঠা', 'OCR Confidence'];
      const csvRows = [headers.join(',')];

      for (const r of results) {
        csvRows.push([
          `"${(r.name || '').replace(/"/g, '""')}"`,
          `"${(r.voterNumber || '').replace(/"/g, '""')}"`,
          `"${(r.fatherName || '').replace(/"/g, '""')}"`,
          `"${(r.motherName || '').replace(/"/g, '""')}"`,
          `"${(r.dateOfBirth || '').replace(/"/g, '""')}"`,
          `"${(r.address || '').replace(/"/g, '""')}"`,
          `"${(r.pdfFileName || '').replace(/"/g, '""')}"`,
          `"${r.pageNumber}"`,
          `"${Math.round(r.ocrConfidence * 100)}%"`
        ].join(','));
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="voter_search_results.csv"');
      res.send('\uFEFF' + csvRows.join('\r\n'));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/export/json', (req, res) => {
    try {
      const params: SearchParams = {
        name: req.query.name as string,
        fatherName: req.query.fatherName as string,
        motherName: req.query.motherName as string,
        dateOfBirth: req.query.dateOfBirth as string,
        voterNumber: req.query.voterNumber as string,
        query: req.query.query as string,
        district: req.query.district as string,
        gender: req.query.gender as string,
        upazila: req.query.upazila as string,
        union: (req.query.union || req.query.unionName) as string,
        village: (req.query.village || req.query.voterArea) as string,
        searchMode: (req.query.searchMode as 'exact' | 'partial' | 'fuzzy') || 'partial',
        page: 1,
        limit: 10000
      };
      const { results, total } = searchVoters(params);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="voter_search_results.json"');
      res.json({ total, exportDate: new Date().toISOString(), results });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/seed-samples', async (req, res) => {
    try {
      await seedSampleVoterData();
      res.json({ success: true, message: 'নমুনা ভোটার তালিকা ডাটাবেজে ইনডেক্স করা হয়েছে।' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);

    if (process.env.GOOGLE_DRIVE_API_KEY) {
      setTimeout(() => {
        syncGoogleDriveFolders().catch((err) => {
          console.error('Initial Google Drive sync failed:', err);
        });
      }, 5000);

      setInterval(() => {
        syncGoogleDriveFolders().catch((err) => {
          console.error('Scheduled Google Drive sync failed:', err);
        });
      }, 6 * 60 * 60 * 1000);
    }
  });
}

startServer();

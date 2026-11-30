import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  saveDocument,
  updateDocumentProgress,
  findDocumentByHash,
  getDocumentById,
  insertVotersBatch,
  DbDocument,
  DbVoter,
  db
} from './db.ts';
import { extractDocumentHeader, parseVoterRecordsFromPage, DocumentHeaderInfo } from './voterParser.ts';
import { createWorker } from 'tesseract.js';
import { createCanvas } from '@napi-rs/canvas';
import { syncDatabase } from './db.ts';

const HEADER_FIELDS = ['district', 'upazila', 'unionName', 'ward', 'voterArea', 'voterAreaCode'] as const;

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// In-memory queue & worker management for batch jobs
export interface ProcessingJob {
  documentId: string;
  isPaused: boolean;
  isCancelled: boolean;
  progressPercent: number;
}

const activeJobs = new Map<string, ProcessingJob>();

const OCR_RENDER_SCALE = Math.max(
  1,
  Math.min(2.5, Number(process.env.OCR_RENDER_SCALE || 2.5))
);

function logMemory(label: string) {
  const m = process.memoryUsage();
  console.log(
    `[MEMORY] ${label} | RSS=${(m.rss / 1024 / 1024).toFixed(2)} MB | HeapUsed=${(m.heapUsed / 1024 / 1024).toFixed(2)} MB | External=${(m.external / 1024 / 1024).toFixed(2)} MB | ArrayBuffers=${(m.arrayBuffers / 1024 / 1024).toFixed(2)} MB`
  );
}

async function renderPdfPageToPng(page: any): Promise<Buffer> {
  logMemory('before canvas render');
  const viewport = page.getViewport({ scale: OCR_RENDER_SCALE });
  const width = Math.ceil(viewport.width);
  const height = Math.ceil(viewport.height);
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');

  try {
    await page.render({
      canvasContext: context as any,
      viewport,
      canvasFactory: {
        create: () => ({ canvas, context }),
        reset: () => {},
        destroy: () => {}
      }
    }).promise;

    const png = canvas.toBuffer('image/png');
    logMemory('after canvas render');
    return png;
  } finally {
    // Release references promptly; only one rendered page is kept in memory.
    canvas.width = 1;
    canvas.height = 1;
  }
}

async function recognizeScannedPage(
  page: any,
  worker: any
): Promise<{ text: string; confidence: number }> {
  logMemory('before OCR page render');
  const image = await renderPdfPageToPng(page);
  logMemory('before Tesseract recognize');
  const result = await worker.recognize(image);
  logMemory('after Tesseract recognize');
  const text = String(result?.data?.text || '').trim();
  const confidence = Number(result?.data?.confidence);
  return {
    text,
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence / 100)) : 0
  };
}

/**
 * Calculate SHA-256 checksum of a file
 */
export function calculateFileHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (data) => hash.update(data));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

/**
 * Check if extracted text from a page is reliable or looks scanned/corrupted
 */
export function isTextScannedOrCorrupted(text: string): boolean {
  if (!text || text.trim().length < 40) return true;

  // Check for Bengali Unicode characters range: \u0980-\u09FF
  const bengaliChars = text.match(/[\u0980-\u09FF]/g) || [];
  const ratio = bengaliChars.length / text.length;

  // If text contains very few Bengali characters or is mostly garbled ASCII/symbols
  if (ratio < 0.25 && text.length > 50) return true;

  // Check for presence of voter keywords
  const hasVoterKeyword = /(?:ভোটার|নাম|পিতা|মাতা|ঠিকানা|নির্বাচন|তািলকা|নńর|িপতা)/i.test(text);
  if (!hasVoterKeyword) return true;

  // Election Commission PDFs ship a visually-ordered, broken font encoding:
  // the extracted text looks Bengali but vowel signs land BEFORE their
  // consonant ("িপতা" for "পিতা", "ভাটার" for "ভোটার", "যেশার" for "যশোর").
  // Parsing that text yields garbage names and almost no records, so detect
  // the corruption markers and route the page to OCR, which reads the
  // correctly rendered page image instead. In correct Unicode Bengali a
  // vowel sign (combining mark) can never start a word after a space.
  const misplacedVowelSigns = (text.match(/[\s\n][\u09BF\u09C7\u09C8\u09CB\u09CC\u09C3\u09D7]/g) || []).length;
  const garbledWords = (text.match(/ভাটার|তািলকা|যেশার|কিমশন|িনবাচন/g) || []).length;
  if (misplacedVowelSigns >= 15 || garbledWords >= 3) return true;

  // Second corruption style found in other EC print batches: the labels
  // survive but name glyphs are substituted with Latin-1 / Latin Extended
  // junk characters (e.g. "আļাস", "সাহারন Ïনছা", "শাশÎা"). Such characters
  // never occur in genuine Bengali or English text, so even a few of them
  // prove the text layer is corrupt and the page must go to OCR.
  const junkGlyphs = (text.match(/[\u00C0-\u00FF\u0100-\u017F\u0192\u01E4\u01E5]/g) || []).length;
  if (junkGlyphs >= 3) return true;

  return false;
}

/**
 * Process a PDF document incrementally page-by-page
 */
export async function processPdfDocument(
  documentId: string,
  onProgress?: (processedPages: number, totalPages: number, recordsFound: number) => void
): Promise<{ success: boolean; totalRecords: number; error?: string }> {
  const doc = getDocumentById(documentId);
  if (!doc) {
    return { success: false, totalRecords: 0, error: 'ডকুমেন্ট পাওয়া যায়নি' };
  }

  const job: ProcessingJob = {
    documentId,
    isPaused: false,
    isCancelled: false,
    progressPercent: 0
  };
  activeJobs.set(documentId, job);

  try {
    logMemory(`start PDF processing: ${doc.original_name}`);
    updateDocumentProgress(documentId, doc.processed_pages, doc.total_records, 'processing', doc.ocr_status);

    const pdfBuffer = fs.readFileSync(doc.file_path);
    logMemory(`after PDF read: ${doc.original_name} (${(pdfBuffer.length / 1024 / 1024).toFixed(2)} MB)`);

    let processedPages = doc.processed_pages || 0;
    let totalRecords = doc.total_records || 0;
    // No hardcoded area defaults: a header field that cannot be read from
    // the document itself stays empty instead of silently stamping every
    // record with one fixed district/upazila/union (which corrupts the
    // area browse filters for documents from any other area).
    let docHeader: DocumentHeaderInfo = {
      district: doc.district || '',
      upazila: doc.upazila || '',
      unionName: doc.union_name || '',
      ward: doc.ward || '',
      voterArea: doc.voter_area || '',
      voterAreaCode: doc.voter_area_code || ''
    };
    const headerVotes = new Map<string, Map<string, number>>();

    // Lazy OCR worker
    let tesseractWorker: any = null;
    let documentUsedOcr = false;
    let documentOcrConfidence = 1.0;

    // Load pdfjs for both page count and text extraction. Avoid loading the
    // same PDF a second time through pdf-lib because that duplicates large
    // scanned PDFs in memory on small Render instances.
    // @ts-ignore
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    logMemory('before PDF.js load');
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      disableFontFace: true,
      useSystemFonts: false,
      isEvalSupported: false
    });
    const loadedPdf = await loadingTask.promise;
    const pageCount = loadedPdf.numPages;
    logMemory(`after PDF.js load: pages=${pageCount}`);

    for (let pageNum = processedPages + 1; pageNum <= pageCount; pageNum++) {
      // Check pause / cancel
      if (job.isCancelled) {
        updateDocumentProgress(documentId, processedPages, totalRecords, 'failed', 'failed', 'ব্যবহারকারী বাতিল করেছেন');
        activeJobs.delete(documentId);
        return { success: false, totalRecords, error: 'বাতিল করা হয়েছে' };
      }
      while (job.isPaused) {
        await new Promise((res) => setTimeout(res, 500));
        if (job.isCancelled) break;
      }

      logMemory(`before page ${pageNum}/${pageCount}`);
      const page = await loadedPdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      logMemory(`after text extraction page ${pageNum}/${pageCount}`);
      let extractedText = textContent.items
        .map((item: any) => item.str || '')
        .join(' ');

      let ocrUsed = false;
      let ocrConfidence = 1.0;

      // Check if text is scanned or insufficient
      const isScanned = isTextScannedOrCorrupted(extractedText);

      if (isScanned) {
        ocrUsed = true;
        try {
          if (!tesseractWorker) {
            tesseractWorker = await createWorker('ben', 1);
          }

          const ocrResult = await recognizeScannedPage(page, tesseractWorker);
          if (ocrResult.text.length >= 10) {
            extractedText = ocrResult.text;
            ocrConfidence = ocrResult.confidence;
            documentUsedOcr = true;
            documentOcrConfidence = Math.min(documentOcrConfidence, ocrConfidence);
          } else {
            ocrConfidence = 0;
          }
        } catch (ocrErr) {
          ocrConfidence = 0;
          console.warn(`OCR failed on page ${pageNum}:`, ocrErr);
        }
      }

      // Header info from the first 3 pages, decided by majority vote:
      // one page whose header OCR misreads an area name cannot override
      // the pages that agree. After the loop, the voted header is
      // re-stamped onto every record so the whole list carries one
      // identical, exact set of area names.
      if (pageNum <= 3 && extractedText) {
        const headerFound = extractDocumentHeader(extractedText);
        for (const field of HEADER_FIELDS) {
          const value = (headerFound[field] || '').trim();
          if (!value) continue;
          if (!headerVotes.has(field)) headerVotes.set(field, new Map());
          const m = headerVotes.get(field)!;
          m.set(value, (m.get(value) || 0) + 1);
          let winner = '';
          let winnerCount = 0;
          for (const [v, c] of m) {
            if (c > winnerCount) { winner = v; winnerCount = c; }
          }
          if (winner) (docHeader as any)[field] = winner;
        }
      }

      // Extract voter records
      const voters = parseVoterRecordsFromPage(
        extractedText,
        docHeader,
        documentId,
        doc.original_name,
        pageNum,
        ocrConfidence
      );

      if (voters.length > 0) {
        insertVotersBatch(voters);
        totalRecords += voters.length;
      }
      logMemory(`after DB insert page ${pageNum}: voters=${voters.length}`);

      // Record page in DB
      db.prepare(`
        INSERT OR REPLACE INTO pages (
          id, document_id, page_number, has_selectable_text, ocr_used, ocr_confidence, raw_text, status, record_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `${documentId}_p${pageNum}`,
        documentId,
        pageNum,
        isScanned ? 0 : 1,
        ocrUsed ? 1 : 0,
        ocrConfidence,
        extractedText.slice(0, 500),
        'completed',
        voters.length
      );

      processedPages = pageNum;
      job.progressPercent = Math.round((processedPages / pageCount) * 100);

      // Save intermediate progress every 5 pages or last page
      if (processedPages % 5 === 0 || processedPages === pageCount) {
        updateDocumentProgress(
          documentId,
          processedPages,
          totalRecords,
          processedPages === pageCount ? 'completed' : 'processing',
          documentUsedOcr ? 'completed' : 'not_needed'
        );
        // Push page-level progress to Turso so a Render restart can resume
        // from the last persisted page instead of losing the whole document.
        await syncDatabase().catch((err) => {
          console.warn('Persistent progress sync failed:', err);
        });
      }

      logMemory(`completed page ${pageNum}/${pageCount}`);

      if (onProgress) {
        onProgress(processedPages, pageCount, voters.length);
      }
    }

    // Re-stamp the majority-voted header onto every record of this
    // document: one list, one exact spelling of district, upazila,
    // union, ward and voter area on all its records.
    {
      const stampCols: Record<string, string> = {
        district: docHeader.district || '',
        upazila: docHeader.upazila || '',
        union_name: docHeader.unionName || '',
        ward: docHeader.ward || '',
        voter_area: docHeader.voterArea || '',
        voter_area_code: docHeader.voterAreaCode || ''
      };
      const entries = Object.entries(stampCols).filter(([, v]) => v !== '');
      if (entries.length > 0) {
        const sets = entries.map(([k]) => `${k} = ?`).join(', ');
        db.prepare(`UPDATE voters SET ${sets} WHERE document_id = ?`)
          .run(...entries.map(([, v]) => v), documentId);
      }
    }

    if (tesseractWorker) {
      await tesseractWorker.terminate();
      logMemory('after Tesseract worker terminate');
    }

    if (loadedPdf && typeof (loadedPdf as any).destroy === 'function') {
      await (loadedPdf as any).destroy().catch(() => {});
    }
    logMemory('after PDF.js destroy');

    updateDocumentProgress(
      documentId,
      pageCount,
      totalRecords,
      'completed',
      documentUsedOcr ? 'completed' : 'not_needed'
    );
    await syncDatabase().catch((err) => {
      console.warn('Final persistent database sync failed:', err);
    });

    activeJobs.delete(documentId);
    return { success: true, totalRecords };
  } catch (error: any) {
    logMemory('PDF processing failure');
    console.error('Error processing PDF:', error);
    // Preserve the latest persisted page/record checkpoint instead of reverting
    // to the document values captured before processing started.
    const latest = getDocumentById(documentId);
    updateDocumentProgress(
      documentId,
      latest?.processed_pages || 0,
      latest?.total_records || 0,
      'failed',
      'failed',
      error.message
    );
    await syncDatabase().catch((syncErr) => {
      console.warn('Persistent failure-state sync failed:', syncErr);
    });
    activeJobs.delete(documentId);
    return {
      success: false,
      totalRecords: latest?.total_records || 0,
      error: error.message
    };
  }
}

/**
 * Pause processing of a document
 */
export function pauseProcessing(documentId: string): boolean {
  const job = activeJobs.get(documentId);
  if (job) {
    job.isPaused = true;
    updateDocumentProgress(documentId, 0, 0, 'paused', 'in_progress');
    return true;
  }
  return false;
}

/**
 * Resume processing of a document
 */
export function resumeProcessing(documentId: string): boolean {
  const job = activeJobs.get(documentId);
  if (job && job.isPaused) {
    job.isPaused = false;
    return true;
  }
  // Start job if not running
  processPdfDocument(documentId);
  return true;
}

/**
 * Get active job status
 */
export function getJobStatus(documentId: string) {
  return activeJobs.get(documentId) || null;
}

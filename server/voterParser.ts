import { normalizeBengaliText, normalizeDate, bengaliToEnglishDigits } from './bengaliNormalizer.ts';
import { DbVoter } from './db.ts';

export interface ExtractedVoter {
  serialNumber: string;
  name: string;
  voterNumber: string;
  fatherName: string;
  motherName: string;
  occupation: string;
  dateOfBirth: string;
  address: string;
  originalText: string;
  ocrConfidence: number;
}

export interface DocumentHeaderInfo {
  district?: string;
  upazila?: string;
  unionName?: string;
  ward?: string;
  voterArea?: string;
  voterAreaCode?: string;
}

/**
 * Clean OCR artifacts commonly produced by Tesseract/Traineddata on old Bengali voter fonts
 */
export function cleanBengaliOcrArtifacts(raw: string): string {
  if (!raw) return '';

  return raw
    // Common OCR misreadings of voter list label keywords
    .replace(/Ïভাটার/g, 'ভোটার')
    .replace(/ভাটার/g, 'ভোটার')
    .replace(/নńর/g, 'নম্বর')
    .replace(/নং:/g, 'নং:')
    .replace(/িপতা:/g, 'পিতা:')
    .replace(/জĥ/g, 'জন্ম')
    .replace(/তািরখ/g, 'তারিখ')
    .replace(/িঠকানা/g, 'ঠিকানা')
    .replace(/Ïপশা/g, 'পেশা')
    .replace(/Ïজলা/g, 'জেলা')
    .replace(/উপেজলা/g, 'উপজেলা')
    .replace(/Ïপৗরসভা/g, 'পৌরসভা')
    .replace(/কËাŒটনেমŒট/g, 'ক্যান্টনমেন্ট')
    .replace(/ÏবাডÎ/g, 'বোর্ড')
    .replace(/ওয়াডÎ/g, 'ওয়ার্ড')
    .replace(/Ïদয়াড়া/g, 'দেয়াড়া')
    .replace(/Ïতঘিরয়া/g, 'তেঘরিয়া')
    .replace(/Ïতঘািরয়া/g, 'তেঘরিয়া')
    .replace(/Ïমাছাঃ/g, 'মোছাঃ')
    .replace(/Ïমাঃ/g, 'মোঃ')
    .replace(/Ïবগম/g, 'বেগম')
    .replace(/Ĵকােশর/g, 'প্রকাশের')
    .replace(/সবÎেমাট/g, 'সর্বমোট')
    .replace(/Ïমাট/g, 'মোট')
    .replace(/পুƁষ/g, 'পুরুষ')
    .replace(/মিহলা/g, 'মহিলা')
    .replace(/চূড়াĢ/g, 'চূড়ান্ত')
    .replace(/িনবÎাচন/g, 'নির্বাচন')
    .replace(/কিমশন/g, 'কমিশন')
    .replace(/অûল/g, 'অঞ্চল')
    .replace(/ডাকঘর/g, 'ডাকঘর')
    .replace(/ÏপাŞেকাড/g, 'পোস্টকোড')
    .replace(/গৃিহনী/g, 'গৃহিনী')
    .replace(/ছাĔ\/ছাĔী/g, 'ছাত্র/ছাত্রী')
    .replace(/ăাইভার/g, 'ড্রাইভার')
    .replace(/Řিমক/g, 'শ্রমিক')
    .replace(/িশÙক/g, 'শিক্ষক')
    .replace(/বËবসা/g, 'ব্যবসা')
    .replace(/ডিল/g, 'ডলি')
    .replace(/বাſ/g, 'বানু')
    .replace(/ভান/g, 'বানু')
    .replace(/ভাſ/g, 'ভানু');
}

/**
 * Extract document header metadata from page text
 */
/**
 * Bound a header value: on single-line text (pdf.js joins a whole page
 * into one line) a capture can otherwise swallow the rest of the header
 * and the first voter block. Cut at the next header keyword and cap.
 */
function cleanHeaderValue(v: string): string {
  return v
    .split(/সিটি কর্পোরেশন|পৌরসভা|উপজেলা|ইউনিয়ন|ওয়ার্ড|ডাকঘর|পোস্টকোড|ভোটার\s*এলাকা|জেলা/)[0]
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}


export function extractDocumentHeader(text: string): DocumentHeaderInfo {
  const cleaned = cleanBengaliOcrArtifacts(text);
  const info: DocumentHeaderInfo = {};

  // District: জেলা: [value]
  const distMatch = cleaned.match(/জেলা\s*:\s*([^\n\r,]+)/i);
  if (distMatch) info.district = cleanHeaderValue(distMatch[1]);

  // Upazila/Thana: উপজেলা/থানা\s*:\s*([^\n\r,]+)
  const upaMatch = cleaned.match(/উপজেলা(?:\/থানা)?\s*:\s*([^\n\r,]+)/i);
  if (upaMatch) info.upazila = cleanHeaderValue(upaMatch[1]);

  // Union: ইউনিয়ন/ওয়ার্ড/ক্যাঃ বোঃ\s*:\s*([^\n\r,]+)
  const unionMatch = cleaned.match(/ইউনিয়ন(?:\/[^\:]+)?\s*:\s*([^\n\r,]+)/i);
  if (unionMatch) info.unionName = cleanHeaderValue(unionMatch[1]);

  // Ward: ওয়ার্ড নম্বর\s*(?:\([^\)]+\))?\s*:\s*([০-৯0-9]+)/i
  const wardMatch = cleaned.match(/ওয়ার্ড\s*নম্বর[^\:]*:\s*([০-৯0-9]+)/i);
  if (wardMatch) info.ward = wardMatch[1].trim();

  // Voter Area: ভোটার এলাকার নাম\s*:\s*([^\n\r,]+)
  const areaMatch = cleaned.match(/ভোটার\s*এলাকার\s*নাম\s*:\s*([^\n\r,]+)/i);
  if (areaMatch) info.voterArea = cleanHeaderValue(areaMatch[1]);

  // Voter Area Code: ভোটার এলাকার নম্বর\s*:\s*([০-৯0-9]+)/i
  const codeMatch = cleaned.match(/ভোটার\s*এলাকার\s*(?:কোড|নম্বর|নং)\s*:\s*([০-৯0-9]+)/i);
  if (codeMatch) info.voterAreaCode = codeMatch[1].trim();

  // Guard: on single-line text a label regex can jump across the header
  // and capture the publication date (e.g. union = "২৪/১১/২০২৫" for
  // pourashava areas whose union cell is empty). A date is never a valid
  // area name — drop any field that contains one.
  for (const k of Object.keys(info) as (keyof DocumentHeaderInfo)[]) {
    const v = info[k];
    if (v && /[০-৯0-9]{2}\/[০-৯0-9]{2}\/[০-৯0-9]{4}/.test(v)) delete info[k];
  }

  return info;
}

/**
 * Parse page text into individual voter records
 */
export function parseVoterRecordsFromPage(
  rawPageText: string,
  docHeader: DocumentHeaderInfo,
  documentId: string,
  pdfFileName: string,
  pageNumber: number,
  pageOcrConfidence: number = 0.95
): DbVoter[] {
  const cleaned = cleanBengaliOcrArtifacts(rawPageText);
  const results: DbVoter[] = [];

  // Match voter blocks starting with serial number e.g. "০০০১. নাম:" or "১২৩৪. নাম:" or "০০০১."
  // RegEx to find voter record beginnings
  const serialRegex = /(?:^|[\s\n\r])([০-৯0-9]{2,5})\s*[\.\:\-]?\s*(?:নাম\s*:|মাইগ্রেট|স্থানান্তরিত)/g;
  const matches = [...cleaned.matchAll(serialRegex)];

  if (matches.length === 0) {
    // Fallback: try splitting by "নাম:" if serial numbers aren't prefixing cleanly
    const nameMatches = [...cleaned.matchAll(/(?:^|[\s\n\r])\s*(?:([০-৯0-9]+)\s*[\.\:\-]?)?\s*নাম\s*:\s*([^\n\r]+)/g)];
    if (nameMatches.length > 0) {
      for (let i = 0; i < nameMatches.length; i++) {
        const startIdx = nameMatches[i].index || 0;
        const endIdx = i + 1 < nameMatches.length ? (nameMatches[i + 1].index || cleaned.length) : cleaned.length;
        const block = cleaned.substring(startIdx, endIdx);
        const voter = parseSingleVoterBlock(block, docHeader, documentId, pdfFileName, pageNumber, nameMatches[i][1] || `${i + 1}`, pageOcrConfidence);
        if (voter) results.push(voter);
      }
    }
    return results;
  }

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const serial = match[1];
    const startIdx = match.index || 0;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index || cleaned.length) : cleaned.length;
    const block = cleaned.substring(startIdx, endIdx).trim();

    // Check if migrated
    if (block.includes('মাইগ্রেট') || block.includes('স্থানান্তরিত')) {
      // Skipped or marked as migrated
      continue;
    }

    const voter = parseSingleVoterBlock(block, docHeader, documentId, pdfFileName, pageNumber, serial, pageOcrConfidence);
    if (voter) {
      results.push(voter);
    }
  }

  // Layout check: on 3-column pages delivered in row-major order, each
  // serial block holds only a name while that voter's number, parents and
  // birth date appear after the following serials. If most blocks lack a
  // voter number, re-parse by zipping the page's field sequences in order.
  const withVoterNo = results.filter((v) => v.voter_number).length;
  if (matches.length >= 3 && withVoterNo < matches.length * 0.6) {
    const zipped = parseByFieldZip(cleaned, docHeader, documentId, pdfFileName, pageNumber, pageOcrConfidence);
    const zippedWithNo = zipped.filter((v) => v.voter_number).length;
    if (zipped.length >= results.length && zippedWithNo > withVoterNo) {
      return zipped;
    }
  }

  return results;
}

const FIELD_LABEL_PATTERN = /(?:ভোটার\s*(?:নম্বর|নং)|পিতা|স্বামী|মাতা|পেশা|জন্ম\s*তারিখ|ঠিকানা)\s*:/;

/**
 * Read one field's value from a voter block: the text after its label,
 * ending where the next field label begins (or at the end of the block).
 * Line-based captures fail on these lists because OCR and pdf.js both
 * deliver layouts where several voters share a single line (3-column
 * pages), so a value must be bounded by labels, not by newlines.
 */
function extractFieldValue(block: string, labelPattern: RegExp): string {
  const m = block.match(labelPattern);
  if (!m || m.index === undefined) return '';
  const rest = block.slice(m.index + m[0].length);
  const cut = rest.search(FIELD_LABEL_PATTERN);
  const raw = cut === -1 ? rest : rest.slice(0, cut);
  return raw.replace(/\s+/g, ' ').trim();
}


/**
 * Parse an individual block containing a single voter's fields
 */
function parseSingleVoterBlock(
  block: string,
  header: DocumentHeaderInfo,
  documentId: string,
  pdfFileName: string,
  pageNumber: number,
  fallbackSerial: string,
  pageOcrConfidence: number = 0.95
): DbVoter | null {
  // Extract serial number if present
  let serialNumber = fallbackSerial;
  const serialMatch = block.match(/^\s*([০-৯0-9]{1,5})\s*[\.\:\-]/);
  if (serialMatch) {
    serialNumber = serialMatch[1];
  }

  const name = extractFieldValue(block, /নাম\s*:/);
  if (!name || name.length < 2) return null;

  // Header text is not a voter: the stamped compact header ("ভোটার এলাকার
  // নাম: …" running into "ভোটার এলাকার নম্বর: …") can be captured as a name
  // on pages that carry header lines but no real records (cover/contents
  // pages), producing phantom records with every field empty. A genuine
  // voter's name never contains these header phrases.
  if (/ভোটার\s*এলাকার|এলাকার\s*নম্বর|ভোটার\s*তালিকা/.test(name)) return null;

  // Extract Voter Number: ভোটার (নম্বর|নং): 8-20 digits
  let voterNumber = '';
  const voterNoMatch = block.match(/ভোটার\s*(?:নম্বর|নং)\s*:\s*([০-৯0-9]{8,20})/i);
  if (voterNoMatch) {
    voterNumber = voterNoMatch[1].trim();
  }

  const fatherName = extractFieldValue(block, /(?:পিতা|স্বামী)\s*:/);
  const motherName = extractFieldValue(block, /মাতা\s*:/);
  const occupation = extractFieldValue(block, /পেশা\s*:/).replace(/,\s*$/, '');

  // Extract Date of Birth: জন্ম তারিখ: DD/MM/YYYY
  let dateOfBirth = '';
  const dobMatch = block.match(/(?:জন্ম\s*তারিখ|জন্ম)\s*:?\s*([০-৯0-9]{1,2}[\/\-\.][০-৯0-9]{1,2}[\/\-\.][০-৯0-9]{2,4})/i);
  if (dobMatch) {
    dateOfBirth = dobMatch[1].trim();
  }

  const address = extractFieldValue(block, /ঠিকানা\s*:/);


  const id = `${documentId}_p${pageNumber}_s${serialNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  // Normalizations for ultra-fast and resilient indexing
  const norm_name = normalizeBengaliText(name);
  const norm_father = normalizeBengaliText(fatherName);
  const norm_mother = normalizeBengaliText(motherName);
  const norm_dob = normalizeDate(dateOfBirth);
  const norm_voter_no = bengaliToEnglishDigits(voterNumber);
  const norm_address = normalizeBengaliText(address);

  // Consolidated search text containing all field variations
  const norm_all = [
    norm_name,
    norm_father,
    norm_mother,
    norm_dob,
    norm_voter_no,
    voterNumber,
    serialNumber,
    bengaliToEnglishDigits(serialNumber),
    norm_address,
    normalizeBengaliText(occupation),
    normalizeBengaliText(header.voterArea || ''),
    normalizeBengaliText(header.district || ''),
    normalizeBengaliText(header.upazila || '')
  ].filter(Boolean).join(' ');

  return {
    id,
    document_id: documentId,
    serial_number: serialNumber,
    name,
    voter_number: voterNumber,
    father_name: fatherName,
    mother_name: motherName,
    occupation,
    date_of_birth: dateOfBirth,
    address,
    district: header.district || '',
    upazila: header.upazila || '',
    union_name: header.unionName || '',
    ward: header.ward || '',
    voter_area: header.voterArea || '',
    voter_area_code: header.voterAreaCode || '',
    pdf_file_name: pdfFileName,
    page_number: pageNumber,
    original_text: block,
    ocr_confidence: pageOcrConfidence,
    bounding_boxes: '',
    norm_name,
    norm_father,
    norm_mother,
    norm_dob,
    norm_voter_no,
    norm_address,
    norm_all,
    created_at: new Date().toISOString()
  };
}

/**
 * Extract every value of one field label on a page, in reading order.
 */
function extractFieldSequence(text: string, labelPattern: RegExp): string[] {
  const values: string[] = [];
  const re = new RegExp(labelPattern.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const rest = text.slice(m.index + m[0].length);
    const cut = rest.search(FIELD_LABEL_PATTERN);
    const raw = cut === -1 ? rest : rest.slice(0, cut);
    values.push(raw.replace(/\s+/g, ' ').trim());
  }
  return values;
}

/**
 * Row-major fallback parser: when a page's fields arrive grouped by field
 * type across the 3 columns (all names, then all voter numbers, then all
 * fathers...), the i-th value of each field belongs to the i-th voter.
 * Each voter's fields are reassembled into a canonical block and parsed by
 * the normal block parser, so normalization stays identical.
 */
function parseByFieldZip(
  cleaned: string,
  docHeader: DocumentHeaderInfo,
  documentId: string,
  pdfFileName: string,
  pageNumber: number,
  pageOcrConfidence: number
): DbVoter[] {
  const nameRe = /([০-৯0-9]{2,5})\s*[\.\:\-]?\s*নাম\s*:\s*([^\n\r]+?)(?=\s*[০-৯0-9]{2,5}\s*[\.\:\-]?\s*নাম\s*:|\s*(?:ভোটার|পিতা|স্বামী|মাতা|পেশা|ঠিকানা)\s*:|$)/gm;
  const nameEntries = [...cleaned.matchAll(nameRe)];
  if (nameEntries.length === 0) return [];

  const voterNos = [...cleaned.matchAll(/ভোটার\s*(?:নম্বর|নং)\s*:\s*([০-৯0-9]{8,20})/g)].map((x) => x[1].trim());
  if (voterNos.length !== nameEntries.length) return [];

  const fathers = extractFieldSequence(cleaned, /(?:পিতা|স্বামী)\s*:/);
  const mothers = extractFieldSequence(cleaned, /মাতা\s*:/);
  const occupations = extractFieldSequence(cleaned, /পেশা\s*:/).map((v) => v.replace(/,\s*$/, ''));
  const dobs = [...cleaned.matchAll(/(?:জন্ম\s*তারিখ|জন্ম)\s*:?\s*([০-৯0-9]{1,2}[\/\-\.][০-৯0-9]{1,2}[\/\-\.][০-৯0-9]{2,4})/g)].map((x) => x[1].trim());
  const addresses = extractFieldSequence(cleaned, /ঠিকানা\s*:/);

  const out: DbVoter[] = [];
  for (let i = 0; i < nameEntries.length; i++) {
    const serial = nameEntries[i][1];
    const synth = [
      `${serial}. নাম: ${nameEntries[i][2].trim()}`,
      `ভোটার নং: ${voterNos[i]}`,
      fathers[i] ? `পিতা: ${fathers[i]}` : '',
      mothers[i] ? `মাতা: ${mothers[i]}` : '',
      occupations[i] || dobs[i] ? `পেশা: ${occupations[i] || ''}${dobs[i] ? `,জন্ম তারিখ:${dobs[i]}` : ''}` : '',
      addresses[i] ? `ঠিকানা: ${addresses[i]}` : ''
    ].filter(Boolean).join('\n');
    const voter = parseSingleVoterBlock(synth, docHeader, documentId, pdfFileName, pageNumber, serial, pageOcrConfidence);
    if (voter) out.push(voter);
  }
  return out;
}

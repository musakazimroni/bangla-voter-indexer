import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Database,
  FileText,
  FileSpreadsheet,
  Download,
  ShieldCheck,
  RefreshCw,
  HardDrive,
  Cpu,
  Layers,
  CheckCircle2,
  Loader2,
  XCircle
} from 'lucide-react';
import { IndexStats } from '../types.ts';

interface IndexDashboardProps {
  stats: IndexStats | null;
  onRefreshStats: () => void;
}

interface DocRow {
  id: string;
  originalName: string;
  status: string;
  totalRecords: number;
  processedPages: number;
  voterArea?: string;
  unionName?: string;
  upazila?: string;
  updatedAt?: string;
}

const TOTAL_TARGET_FILES = 2712;

export const IndexDashboard: React.FC<IndexDashboardProps> = ({ stats, onRefreshStats }) => {
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  const loadDocs = async () => {
    try {
      const res = await fetch('/api/documents', { cache: 'no-store' });
      const data = await res.json().catch(() => []);
      const list: DocRow[] = Array.isArray(data) ? data : (data.documents || []);
      setDocs(list);
      setLastRefresh(new Date());
    } catch {
      // keep the previous list on a transient error
    }
  };

  // Live progress: refresh stats + document list every 15 seconds while
  // this page is open, so indexing progress is visible without a reload.
  useEffect(() => {
    loadDocs();
    const t = setInterval(() => {
      onRefreshStats();
      loadDocs();
    }, 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formatBytes = (bytes?: number) => {
    if (!bytes) return '০ KB';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const doneCount = stats?.processedCount ?? docs.filter((d) => d.status === 'completed').length;
  const processingDocs = docs.filter((d) => d.status === 'processing');
  const failedDocs = docs.filter((d) => d.status === 'failed');
  const progressPct = Math.min(100, (doneCount / TOTAL_TARGET_FILES) * 100);
  const sortedDocs = [...docs].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const statusChip = (status: string) => {
    if (status === 'completed')
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
          <CheckCircle2 className="w-3 h-3" /> সম্পন্ন
        </span>
      );
    if (status === 'processing')
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">
          <Loader2 className="w-3 h-3 animate-spin" /> চলমান
        </span>
      );
    if (status === 'failed')
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold">
          <XCircle className="w-3 h-3" /> ব্যর্থ
        </span>
      );
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
        অপেক্ষমাণ
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Voter Records */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold text-slate-500">মোট ভোটার রেকর্ড</span>
            <div className="text-2xl font-bold text-slate-900 mt-0.5">
              {stats?.totalRecords?.toLocaleString('bn-BD') || '০'}
            </div>
            <span className="text-[11px] text-emerald-600 font-medium">
              FTS5 ইনডেক্স সক্রিয়
            </span>
          </div>
        </div>

        {/* Total PDF Documents */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold text-slate-500">ইনডেক্সকৃত PDF ফাইল</span>
            <div className="text-2xl font-bold text-slate-900 mt-0.5">
              {stats?.documentsCount?.toLocaleString('bn-BD') || '০'}
            </div>
            <span className="text-[11px] text-blue-600 font-medium">
              মোট লক্ষ্য ২,৭১২ ফাইল (পুরুষ ১,৩৫৬ + মহিলা ১,৩৫৬)
            </span>
          </div>
        </div>

        {/* Total Pages Processed */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold text-slate-500">মোট প্রসেসকৃত পৃষ্ঠা</span>
            <div className="text-2xl font-bold text-slate-900 mt-0.5">
              {stats?.totalPages?.toLocaleString('bn-BD') || '০'}
            </div>
            <span className="text-[11px] text-purple-600 font-medium">
              পৃষ্ঠা-অনুযায়ী নেভিগেশন
            </span>
          </div>
        </div>

        {/* Database Size */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <HardDrive className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold text-slate-500">ইনডেক্স ডাটাবেজ সাইজ</span>
            <div className="text-2xl font-bold text-slate-900 mt-0.5">
              {formatBytes(stats?.databaseSizeBytes)}
            </div>
            <span className="text-[11px] text-amber-600 font-medium">
              SQLite FTS5 অপ্টিমাইজড
            </span>
          </div>
        </div>
      </div>

      {/* Live Indexing Progress */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center space-x-2 text-slate-800 font-bold text-base">
            <BarChart3 className="w-5 h-5 text-emerald-600" />
            <h4>লাইভ ইনডেক্সিং অগ্রগতি</h4>
          </div>
          <span className="text-[11px] text-slate-400 flex items-center gap-1">
            <RefreshCw className="w-3 h-3" />
            {lastRefresh ? `সর্বশেষ হালনাগাদ: ${lastRefresh.toLocaleTimeString('bn-BD')}` : 'লোড হচ্ছে...'} • প্রতি ১৫ সেকেন্ডে নিজে নিজে হালনাগাদ হয়
          </span>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          মোট {TOTAL_TARGET_FILES.toLocaleString('bn-BD')}টি PDF-এর মধ্যে সম্পন্ন {doneCount.toLocaleString('bn-BD')}টি
          ({progressPct.toFixed(1)}%)। ইনডেক্সিং চলছে লোকাল OCR ওয়ার্কার দিয়ে — ঝিকরগাছা আগে, তারপর যশোর সদর, তারপর বাকি এলাকা।
        </p>

        <div className="w-full h-3.5 bg-slate-100 rounded-full overflow-hidden mb-4">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-700"
            style={{ width: `${Math.max(progressPct, doneCount > 0 ? 1 : 0)}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-3 mb-4 text-center">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl py-2.5">
            <div className="text-lg font-bold text-emerald-700">{doneCount.toLocaleString('bn-BD')}</div>
            <div className="text-[11px] text-emerald-600 font-medium">সম্পন্ন ফাইল</div>
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-xl py-2.5">
            <div className="text-lg font-bold text-blue-700">{processingDocs.length.toLocaleString('bn-BD')}</div>
            <div className="text-[11px] text-blue-600 font-medium">এখন চলমান</div>
          </div>
          <div className="bg-red-50 border border-red-200 rounded-xl py-2.5">
            <div className="text-lg font-bold text-red-700">{failedDocs.length.toLocaleString('bn-BD')}</div>
            <div className="text-[11px] text-red-600 font-medium">ব্যর্থ ফাইল</div>
          </div>
        </div>

        <div className="text-xs font-semibold text-slate-700 mb-2">ফাইলভিত্তিক অবস্থা (সর্বশেষ আগে):</div>
        <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
          {sortedDocs.length === 0 && (
            <div className="p-3 text-xs text-slate-400">কোনো ফাইলের তথ্য পাওয়া যাচ্ছে না।</div>
          )}
          {sortedDocs.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-slate-800">
                  {(d.originalName || '').slice(0, 6)}
                  {d.voterArea ? ` — ${d.voterArea}` : ''}
                  {d.unionName ? ` (${d.unionName})` : ''}
                </span>
                <span className="block text-[11px] text-slate-400 truncate">{d.originalName}</span>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-slate-500">
                  {(d.totalRecords || 0).toLocaleString('bn-BD')} রেকর্ড • {(d.processedPages || 0).toLocaleString('bn-BD')} পৃষ্ঠা
                </span>
                {statusChip(d.status)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Index Management & Export Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Data Export Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center space-x-2 text-emerald-700 font-bold text-base mb-1">
              <FileSpreadsheet className="w-5 h-5" />
              <h4>ভোটার ডেটা এক্সপোর্ট</h4>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              ইনডেক্স করা ভোটার তালিকা বাংলা ফন্ট (UTF-8 BOM) সহ Excel বা স্প্রেডশিটে ব্যবহারের জন্য সরাসরি CSV অথবা JSON ফাইল আকারে ডাউনলোড করুন।
            </p>

            <div className="space-y-2 text-xs text-slate-600 mb-6 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div className="font-semibold text-slate-800">এক্সপোর্টকৃত ফিল্ডসমূহ:</div>
              <p>নাম, ভোটার নং, পিতার নাম, মাতার নাম, জন্মতারিখ, ঠিকানা, ফাইলের নাম, পৃষ্ঠা, OCR Confidence</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/api/export/csv"
              download="bengali_voters_export.csv"
              className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition-colors flex items-center justify-center space-x-1.5"
            >
              <Download className="w-4 h-4" />
              <span>CSV ফাইল ডাউনলোড</span>
            </a>

            <a
              href="/api/export/json"
              download="bengali_voters_export.json"
              className="flex-1 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs shadow-xs transition-colors flex items-center justify-center space-x-1.5"
            >
              <Download className="w-4 h-4" />
              <span>JSON ফাইল ডাউনলোড</span>
            </a>
          </div>
        </div>

        {/* System Status Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center space-x-2 text-slate-800 font-bold text-base mb-1">
              <Cpu className="w-5 h-5 text-emerald-600" />
              <h4>সিস্টেম স্থিতি</h4>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              ইনডেক্সিং চলছে লোকাল OCR ওয়ার্কার দিয়ে — প্রতিটি PDF-র প্রতিটি ভোটার-বাক্স আলাদা করে পড়ে যাচাই করা হেডারসহ সার্ভারে ওঠে। অগ্রগতি উপরের লাইভ অংশে দেখা যাচ্ছে।
            </p>

            <div className="space-y-2 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200 mb-4">
              <div className="flex items-center justify-between">
                <span>শেষ ইনডেক্সিং সময়:</span>
                <span className="font-semibold text-slate-800">
                  {stats?.lastIndexedAt ? new Date(stats.lastIndexedAt).toLocaleTimeString('bn-BD') : 'তথ্য নেই'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ব্যর্থ ডকুমেন্ট সংখ্যা:</span>
                <span className="font-semibold text-slate-800">{(stats?.failedCount || 0).toLocaleString('bn-BD')} টি</span>
              </div>
              <div className="flex items-center justify-between">
                <span>ইনডেক্সিং পদ্ধতি:</span>
                <span className="font-semibold text-emerald-700">লোকাল OCR ওয়ার্কার (বাক্সভিত্তিক)</span>
              </div>
              <div className="flex items-center justify-between">
                <span>সার্ভার থেকে ড্রাইভ সিঙ্ক:</span>
                <span className="font-semibold text-slate-700">বন্ধ (বিকৃত ডেটা তৈরি করত বলে বন্ধ রাখা হয়েছে)</span>
              </div>
              <div className="flex items-center justify-between">
                <span>লোকাল প্রাইভেসি মোড:</span>
                <span className="font-semibold text-emerald-700">সক্রিয় (সম্পূর্ণ লোকাল প্রসেসিং)</span>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-5">
            দ্রষ্টব্য: আগের "গুগল ড্রাইভ সিংক" ও "নমুনা ভোটার তালিকা রি-লোড" বাটন দুটি সরিয়ে দেওয়া হয়েছে — সার্ভার-সিঙ্ক বিকৃত (ভাঙা) ডেটা তুলত, আর নমুনা-লোড আসল ডাটাবেজে কৃত্রিম রেকর্ড ঢুকিয়ে দিত।
          </p>
        </div>
      </div>

      {/* Security & Privacy Card */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex items-start space-x-3 text-xs text-emerald-900">
        <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div>
          <span className="font-bold block text-sm mb-0.5">লোকাল ডাটাবেজ ও সম্পূর্ণ গোপনীয়তা নীতি:</span>
          <span>
            সমস্ত আপলোড করা ভোটার তালিকা এবং সার্চ ইনডেক্স এই সিস্টেমের স্থানীয় SQLite ডাটাবেজে স্থায়ীভাবে সংরক্ষিত থাকে। কোনো ব্যক্তিগত ভোটার ডেটা তৃতীয় পক্ষের ক্লাউড সার্ভার বা পাবলিক এপিআইতে পাঠানো হয় না।
          </span>
        </div>
      </div>
    </div>
  );
};

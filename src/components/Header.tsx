import React from 'react';
import { Search, FileText, BarChart3, FlaskConical, Database, ShieldCheck } from 'lucide-react';

interface HeaderProps {
  activeTab: 'search' | 'documents' | 'dashboard' | 'test';
  setActiveTab: (tab: 'search' | 'documents' | 'dashboard' | 'test') => void;
  totalRecords: number;
}

export const Header: React.FC<HeaderProps> = ({ activeTab, setActiveTab, totalRecords }) => {
  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-h-16 py-2">
          {/* Logo & Bengali Main Title */}
          <div className="flex items-center space-x-3 cursor-pointer min-w-0" onClick={() => setActiveTab('search')}>
            <div className="w-10 h-10 shrink-0 rounded-xl bg-emerald-600 flex items-center justify-center text-white shadow-sm ring-4 ring-emerald-50">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
                  বাংলা ভোটার লিস্ট সার্চ
                </h1>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <ShieldCheck className="w-3 h-3 mr-1 text-emerald-700" />
                  সার্চ ইনডেক্স সক্রিয়
                </span>
              </div>
              <p className="text-xs text-slate-500 hidden md:block">
                হাজার হাজার PDF ফাইলের মধ্যে নাম, জন্মতারিখ, বাবার নাম বা মায়ের নাম দিয়ে দ্রুত খুঁজুন
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="w-full sm:w-auto grid grid-cols-4 sm:flex sm:items-center gap-1.5 p-1.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 shadow-inner">
            <button
              id="nav-search-tab"
              onClick={() => setActiveTab('search')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3.5 py-2 rounded-xl text-[11px] leading-tight sm:text-sm font-medium border transition-all ${
                activeTab === 'search'
                  ? 'bg-gradient-to-b from-emerald-500 to-emerald-700 text-white font-semibold border-emerald-700 shadow-md shadow-emerald-600/30'
                  : 'bg-white text-slate-600 border-emerald-100 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              <Search className="w-4 h-4 shrink-0" />
              <span>অনুসন্ধান</span>
            </button>

            <button
              id="nav-documents-tab"
              onClick={() => setActiveTab('documents')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3.5 py-2 rounded-xl text-[11px] leading-tight sm:text-sm font-medium border transition-all ${
                activeTab === 'documents'
                  ? 'bg-gradient-to-b from-emerald-500 to-emerald-700 text-white font-semibold border-emerald-700 shadow-md shadow-emerald-600/30'
                  : 'bg-white text-slate-600 border-emerald-100 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">ডকুমেন্ট লাইব্রেরি</span>
              <span className="sm:hidden">লাইব্রেরি</span>
            </button>

            <button
              id="nav-dashboard-tab"
              onClick={() => setActiveTab('dashboard')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3.5 py-2 rounded-xl text-[11px] leading-tight sm:text-sm font-medium border transition-all ${
                activeTab === 'dashboard'
                  ? 'bg-gradient-to-b from-emerald-500 to-emerald-700 text-white font-semibold border-emerald-700 shadow-md shadow-emerald-600/30'
                  : 'bg-white text-slate-600 border-emerald-100 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">ইনডেক্স স্ট্যাটাস</span>
              <span className="sm:hidden">স্ট্যাটাস</span>
            </button>

            <button
              id="nav-test-tab"
              onClick={() => setActiveTab('test')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3.5 py-2 rounded-xl text-[11px] leading-tight sm:text-sm font-medium border transition-all ${
                activeTab === 'test'
                  ? 'bg-gradient-to-b from-emerald-500 to-emerald-700 text-white font-semibold border-emerald-700 shadow-md shadow-emerald-600/30'
                  : 'bg-white text-slate-600 border-emerald-100 hover:border-emerald-400 hover:text-emerald-700'
              }`}
            >
              <FlaskConical className="w-4 h-4 shrink-0" />
              <span>টেস্ট মোড</span>
            </button>
          </nav>
        </div>
      </div>
    </header>
  );
};

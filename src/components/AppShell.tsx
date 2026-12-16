import { useEffect, useState, type ReactNode } from 'react';
import {
  GraduationCap,
  LayoutDashboard,
  Menu,
  Plus,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import type { NavPage } from '../types/student';

interface AppShellProps {
  currentPage: NavPage;
  totalStudents: number;
  onNavigate: (page: NavPage) => void;
  onOpenAddModal: () => void;
  onRequestResetSeed: () => void;
  children: ReactNode;
}

export function AppShell({
  currentPage,
  totalStudents,
  onNavigate,
  onOpenAddModal,
  onRequestResetSeed,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSelectPage = (page: NavPage) => {
    onNavigate(page);
    setMobileMenuOpen(false);
  };

  const pageTitle = currentPage === 'dashboard' ? 'لوحة المعلومات' : 'إدارة الطلاب';

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white px-4 py-5">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <GraduationCap className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 whitespace-nowrap">
                بوابة المدرسة
              </p>
              <p className="text-xs text-slate-500 whitespace-nowrap">
                شؤون الطلاب والصفوف
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 lg:hidden"
            aria-label="إغلاق القائمة الجانبية"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="التنقل الرئيسي" className="space-y-1">
          <button
            type="button"
            onClick={() => handleSelectPage('dashboard')}
            aria-current={currentPage === 'dashboard' ? 'page' : undefined}
            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
              currentPage === 'dashboard'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>لوحة المعلومات</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectPage('students')}
            aria-current={currentPage === 'students' ? 'page' : undefined}
            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
              currentPage === 'students'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>إدارة الطلاب</span>
            </span>
            <span
              className={`text-xs font-mono tabular-nums ${
                currentPage === 'students' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              {totalStudents}
            </span>
          </button>
        </nav>
      </div>

      <div className="border-t border-slate-200 pt-4">
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onRequestResetSeed();
          }}
          className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">استعادة البيانات التجريبية</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-l border-slate-200 bg-white lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] border-l border-slate-200 bg-white shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 lg:hidden"
                aria-label="فتح قائمة التنقل"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="hidden text-slate-500 sm:inline whitespace-nowrap">
                  الإدارة المدرسية
                </span>
                <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
                  /
                </span>
                <h1 className="truncate text-base font-semibold text-slate-900 sm:text-lg">
                  {pageTitle}
                </h1>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>إضافة طالب جديد</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

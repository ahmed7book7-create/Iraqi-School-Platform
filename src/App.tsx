import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { AppShell } from './components/AppShell';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DashboardView } from './components/DashboardView';
import { StudentFormModal } from './components/StudentFormModal';
import { StudentsView } from './components/StudentsView';
import type { GradeLevel, NavPage, Student } from './types/student';
import { computeSchoolStats, filterStudents } from './utils/studentQueries';
import {
  loadStudents,
  resetToSeedStudents,
  saveStudents,
} from './utils/studentStorage';

interface ToastFeedback {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

export default function App() {
  const [initialLoad] = useState(() => loadStudents());
  const [students, setStudents] = useState<Student[]>(initialLoad.students);
  const [storageWarning, setStorageWarning] = useState<string | null>(
    initialLoad.warning ?? null,
  );
  const [currentPage, setCurrentPage] = useState<NavPage>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<GradeLevel | 'الكل'>('الكل');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [studentToDelete, setStudentToDelete] = useState<Student | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [feedback, setFeedback] = useState<ToastFeedback | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const stats = useMemo(() => computeSchoolStats(students), [students]);

  const filteredStudents = useMemo(
    () =>
      filterStudents(students, {
        searchQuery,
        gradeFilter,
      }),
    [students, searchQuery, gradeFilter],
  );

  const recentStudents = useMemo(() => students.slice(0, 5), [students]);

  const showToast = (message: string, tone: 'success' | 'error' = 'success') => {
    setFeedback({ id: Date.now(), message, tone });
  };

  const persistList = (nextStudents: Student[]) => {
    setStudents(nextStudents);
    const saved = saveStudents(nextStudents);
    if (!saved) {
      setStorageWarning(
        'تعذر حفظ التعديلات في التخزين المحلي (localStorage). قد تكون سعة التخزين ممتلئة أو محظورة.',
      );
    } else {
      setStorageWarning(null);
    }
  };

  const handleOpenAddModal = () => {
    setEditingStudent(null);
    setIsFormOpen(true);
  };

  const handleOpenEditModal = (student: Student) => {
    setEditingStudent(student);
    setIsFormOpen(true);
  };

  const handleSaveStudent = (savedStudent: Student, mode: 'add' | 'edit') => {
    if (mode === 'add') {
      persistList([savedStudent, ...students]);
      showToast(`تمت إضافة الطالب "${savedStudent.fullName}" بنجاح.`);
      setCurrentPage('students');
    } else {
      const updated = students.map((item) =>
        item.id === savedStudent.id ? savedStudent : item,
      );
      persistList(updated);
      showToast(`تم تحديث بيانات "${savedStudent.fullName}" بنجاح.`);
    }
    setIsFormOpen(false);
    setEditingStudent(null);
  };

  const handleConfirmDelete = () => {
    if (!studentToDelete) return;
    const deletedName = studentToDelete.fullName;
    const remaining = students.filter((item) => item.id !== studentToDelete.id);
    persistList(remaining);
    setStudentToDelete(null);
    showToast(`تم حذف سجل الطالب "${deletedName}".`);
  };

  const handleConfirmResetSeed = () => {
    const restored = resetToSeedStudents();
    setStudents(restored);
    setSearchQuery('');
    setGradeFilter('الكل');
    setStorageWarning(null);
    setConfirmResetOpen(false);
    showToast('تمت استعادة البيانات التجريبية الافتراضية.');
  };

  const handleOpenStudentsFromDashboard = (grade?: GradeLevel | 'الكل') => {
    if (grade) {
      setGradeFilter(grade);
    }
    setCurrentPage('students');
  };

  return (
    <AppShell
      currentPage={currentPage}
      totalStudents={stats.totalStudents}
      onNavigate={setCurrentPage}
      onOpenAddModal={handleOpenAddModal}
      onRequestResetSeed={() => setConfirmResetOpen(true)}
    >
      {/* Storage Error/Recovery Banner */}
      {storageWarning && (
        <div
          role="alert"
          className="mb-6 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{storageWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setStorageWarning(null)}
            className="rounded p-1 text-amber-700 hover:bg-amber-100"
            aria-label="إغلاق التنبيه"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Action Feedback Banner */}
      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={`mb-6 flex items-center justify-between gap-3 rounded-xl border p-4 text-sm ${
            feedback.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2
              className={`h-4 w-4 shrink-0 ${
                feedback.tone === 'success' ? 'text-emerald-700' : 'text-red-700'
              }`}
              aria-hidden="true"
            />
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded p-1 hover:bg-black/5"
            aria-label="إغلاق الإشعار"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {currentPage === 'dashboard' ? (
        <DashboardView
          stats={stats}
          recentStudents={recentStudents}
          onOpenStudentsPage={handleOpenStudentsFromDashboard}
          onOpenAddModal={handleOpenAddModal}
        />
      ) : (
        <StudentsView
          students={students}
          filteredStudents={filteredStudents}
          searchQuery={searchQuery}
          gradeFilter={gradeFilter}
          onSearchChange={setSearchQuery}
          onGradeFilterChange={setGradeFilter}
          onClearFilters={() => {
            setSearchQuery('');
            setGradeFilter('الكل');
          }}
          onOpenAddModal={handleOpenAddModal}
          onEditStudent={handleOpenEditModal}
          onDeleteStudent={setStudentToDelete}
          onRequestResetSeed={() => setConfirmResetOpen(true)}
        />
      )}

      <StudentFormModal
        isOpen={isFormOpen}
        editingStudent={editingStudent}
        existingStudents={students}
        onClose={() => {
          setIsFormOpen(false);
          setEditingStudent(null);
        }}
        onSave={handleSaveStudent}
      />

      <ConfirmDialog
        isOpen={Boolean(studentToDelete)}
        title="تأكيد حذف الطالب"
        description={
          studentToDelete
            ? `هل أنت متأكد من حذف سجل الطالب "${studentToDelete.fullName}" (الرقم المدرسي: ${studentToDelete.studentNumber})؟ لا يمكن التراجع عن هذه العملية.`
            : ''
        }
        confirmLabel="تأكيد الحذف"
        tone="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setStudentToDelete(null)}
      />

      <ConfirmDialog
        isOpen={confirmResetOpen}
        title="استعادة البيانات التجريبية"
        description="سيتم استبدال قائمة الطلاب الحالية بالبيانات التجريبية الافتراضية وحفظها في المتصفح. هل تريد المتابعة؟"
        confirmLabel="استعادة البيانات"
        tone="neutral"
        onConfirm={handleConfirmResetSeed}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </AppShell>
  );
}

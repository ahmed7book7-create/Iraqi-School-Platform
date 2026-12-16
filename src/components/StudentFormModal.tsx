import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  GRADE_LEVELS,
  SECTIONS,
  STUDENT_STATUSES,
  type Student,
  type StudentFormInput,
  type StudentValidationField,
  type ValidationErrors,
} from '../types/student';
import { generateNextStudentNumber } from '../utils/studentStorage';
import { sanitizeStudentPayload, validateStudentInput } from '../utils/studentValidation';

interface StudentFormModalProps {
  isOpen: boolean;
  editingStudent: Student | null;
  existingStudents: Student[];
  onClose: () => void;
  onSave: (student: Student, mode: 'add' | 'edit') => void;
}

function createInitialFormState(
  editingStudent: Student | null,
  existingStudents: Student[],
): StudentFormInput {
  if (editingStudent) {
    return {
      studentNumber: editingStudent.studentNumber,
      fullName: editingStudent.fullName,
      grade: editingStudent.grade,
      section: editingStudent.section,
      age: String(editingStudent.age),
      guardianName: editingStudent.guardianName,
      guardianPhone: editingStudent.guardianPhone,
      status: editingStudent.status,
      notes: editingStudent.notes ?? '',
    };
  }

  return {
    studentNumber: generateNextStudentNumber(existingStudents),
    fullName: '',
    grade: 'الأول الابتدائي',
    section: 'أ',
    age: '7',
    guardianName: '',
    guardianPhone: '',
    status: 'منتظم',
    notes: '',
  };
}

export function StudentFormModal({
  isOpen,
  editingStudent,
  existingStudents,
  onClose,
  onSave,
}: StudentFormModalProps) {
  const [form, setForm] = useState<StudentFormInput>(() =>
    createInitialFormState(editingStudent, existingStudents),
  );
  const [errors, setErrors] = useState<ValidationErrors>({});

  useEffect(() => {
    if (isOpen) {
      setForm(createInitialFormState(editingStudent, existingStudents));
      setErrors({});
    }
  }, [isOpen, editingStudent, existingStudents]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const updateField = <K extends keyof StudentFormInput>(
    field: K,
    value: StudentFormInput[K],
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field as StudentValidationField]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field as StudentValidationField];
        return next;
      });
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationErrors = validateStudentInput(
      form,
      existingStudents,
      editingStudent?.id,
    );

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    const payload = sanitizeStudentPayload(form, editingStudent ?? undefined);
    onSave(payload, editingStudent ? 'edit' : 'add');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="student-modal-title" className="text-base font-semibold text-slate-900">
            {editingStudent ? 'تعديل بيانات الطالب' : 'إضافة طالب جديد'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="إغلاق النافذة"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Full Name */}
            <div className="sm:col-span-2">
              <label
                htmlFor="field-fullName"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                اسم الطالب الكامل <span className="text-red-600">*</span>
              </label>
              <input
                id="field-fullName"
                type="text"
                value={form.fullName}
                onChange={(e) => updateField('fullName', e.target.value)}
                placeholder="مثال: خالد ياسر العتيبي"
                aria-invalid={Boolean(errors.fullName)}
                className={`min-h-[44px] w-full rounded-lg border px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-2 ${
                  errors.fullName
                    ? 'border-red-500 focus:outline-red-500/20'
                    : 'border-slate-300 focus:border-blue-700 focus:outline-blue-700/20'
                }`}
              />
              {errors.fullName && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.fullName}
                </p>
              )}
            </div>

            {/* Student Number */}
            <div>
              <label
                htmlFor="field-studentNumber"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                الرقم المدرسي <span className="text-red-600">*</span>
              </label>
              <input
                id="field-studentNumber"
                type="text"
                dir="ltr"
                value={form.studentNumber}
                onChange={(e) => updateField('studentNumber', e.target.value)}
                placeholder="2026013"
                aria-invalid={Boolean(errors.studentNumber)}
                className={`min-h-[44px] w-full rounded-lg border px-3.5 font-mono text-sm text-slate-900 focus:outline-2 ${
                  errors.studentNumber
                    ? 'border-red-500 focus:outline-red-500/20'
                    : 'border-slate-300 focus:border-blue-700 focus:outline-blue-700/20'
                }`}
              />
              {errors.studentNumber && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.studentNumber}
                </p>
              )}
            </div>

            {/* Age */}
            <div>
              <label
                htmlFor="field-age"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                العمر (بالسنوات) <span className="text-red-600">*</span>
              </label>
              <input
                id="field-age"
                type="number"
                min={5}
                max={20}
                value={form.age}
                onChange={(e) => updateField('age', e.target.value)}
                aria-invalid={Boolean(errors.age)}
                className={`min-h-[44px] w-full rounded-lg border px-3.5 text-sm text-slate-900 tabular-nums focus:outline-2 ${
                  errors.age
                    ? 'border-red-500 focus:outline-red-500/20'
                    : 'border-slate-300 focus:border-blue-700 focus:outline-blue-700/20'
                }`}
              />
              {errors.age && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.age}
                </p>
              )}
            </div>

            {/* Grade */}
            <div>
              <label
                htmlFor="field-grade"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                الصف الدراسي <span className="text-red-600">*</span>
              </label>
              <select
                id="field-grade"
                value={form.grade}
                onChange={(e) =>
                  updateField('grade', e.target.value as StudentFormInput['grade'])
                }
                aria-invalid={Boolean(errors.grade)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-2 focus:outline-blue-700/20"
              >
                {GRADE_LEVELS.map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </select>
              {errors.grade && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.grade}
                </p>
              )}
            </div>

            {/* Section */}
            <div>
              <label
                htmlFor="field-section"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                الشعبة <span className="text-red-600">*</span>
              </label>
              <select
                id="field-section"
                value={form.section}
                onChange={(e) =>
                  updateField('section', e.target.value as StudentFormInput['section'])
                }
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-2 focus:outline-blue-700/20"
              >
                {SECTIONS.map((section) => (
                  <option key={section} value={section}>
                    شعبة {section}
                  </option>
                ))}
              </select>
            </div>

            {/* Guardian Name */}
            <div>
              <label
                htmlFor="field-guardianName"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                اسم ولي الأمر <span className="text-red-600">*</span>
              </label>
              <input
                id="field-guardianName"
                type="text"
                value={form.guardianName}
                onChange={(e) => updateField('guardianName', e.target.value)}
                placeholder="مثال: ياسر العتيبي"
                aria-invalid={Boolean(errors.guardianName)}
                className={`min-h-[44px] w-full rounded-lg border px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-2 ${
                  errors.guardianName
                    ? 'border-red-500 focus:outline-red-500/20'
                    : 'border-slate-300 focus:border-blue-700 focus:outline-blue-700/20'
                }`}
              />
              {errors.guardianName && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.guardianName}
                </p>
              )}
            </div>

            {/* Guardian Phone */}
            <div>
              <label
                htmlFor="field-guardianPhone"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                رقم التواصل (تجريبي) <span className="text-red-600">*</span>
              </label>
              <input
                id="field-guardianPhone"
                type="tel"
                dir="ltr"
                value={form.guardianPhone}
                onChange={(e) => updateField('guardianPhone', e.target.value)}
                placeholder="0500001099"
                aria-invalid={Boolean(errors.guardianPhone)}
                className={`min-h-[44px] w-full rounded-lg border px-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-2 ${
                  errors.guardianPhone
                    ? 'border-red-500 focus:outline-red-500/20'
                    : 'border-slate-300 focus:border-blue-700 focus:outline-blue-700/20'
                }`}
              />
              {errors.guardianPhone && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.guardianPhone}
                </p>
              )}
            </div>

            {/* Status */}
            <div className="sm:col-span-2">
              <label
                htmlFor="field-status"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                حالة القيد
              </label>
              <div className="flex gap-2">
                {STUDENT_STATUSES.map((statusOption) => (
                  <button
                    key={statusOption}
                    type="button"
                    onClick={() => updateField('status', statusOption)}
                    className={`min-h-[42px] flex-1 rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                      form.status === statusOption
                        ? 'border-blue-700 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {statusOption}
                  </button>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div className="sm:col-span-2">
              <label
                htmlFor="field-notes"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                ملاحظات إدارية (اختياري)
              </label>
              <textarea
                id="field-notes"
                rows={2}
                value={form.notes}
                onChange={(e) => updateField('notes', e.target.value)}
                placeholder="أي ملاحظات أكاديمية أو إدارية..."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-2 focus:outline-blue-700/20"
              />
              {errors.notes && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {errors.notes}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="min-h-[42px] rounded-lg bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              {editingStudent ? 'حفظ التعديلات' : 'إضافة الطالب'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

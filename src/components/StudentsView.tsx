import {
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { GRADE_LEVELS, type GradeLevel, type Student } from '../types/student';

interface StudentsViewProps {
  students: Student[];
  filteredStudents: Student[];
  searchQuery: string;
  gradeFilter: GradeLevel | 'الكل';
  onSearchChange: (value: string) => void;
  onGradeFilterChange: (value: GradeLevel | 'الكل') => void;
  onClearFilters: () => void;
  onOpenAddModal: () => void;
  onEditStudent: (student: Student) => void;
  onDeleteStudent: (student: Student) => void;
  onRequestResetSeed: () => void;
}

export function StudentsView({
  students,
  filteredStudents,
  searchQuery,
  gradeFilter,
  onSearchChange,
  onGradeFilterChange,
  onClearFilters,
  onOpenAddModal,
  onEditStudent,
  onDeleteStudent,
  onRequestResetSeed,
}: StudentsViewProps) {
  const hasActiveFilters = searchQuery.trim().length > 0 || gradeFilter !== 'الكل';

  return (
    <div className="space-y-6">
      {/* Search & Grade Filter Toolbar */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Search Input */}
          <div className="relative flex-1 lg:max-w-md">
            <label htmlFor="student-search-input" className="sr-only">
              البحث عن طالب بالاسم أو الرقم المدرسي
            </label>
            <Search
              className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="student-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="ابحث باسم الطالب أو الرقم المدرسي أو ولي الأمر..."
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pr-10 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-2 focus:outline-blue-700/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute left-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="مسح نص البحث"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Grade Filter: Select on small screens, segmented tabs on xl screens */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-full sm:w-56 xl:hidden">
              <label htmlFor="grade-filter-select" className="sr-only">
                تصفية حسب الصف الدراسي
              </label>
              <select
                id="grade-filter-select"
                value={gradeFilter}
                onChange={(e) =>
                  onGradeFilterChange(e.target.value as GradeLevel | 'الكل')
                }
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-2 focus:outline-blue-700/20"
              >
                <option value="الكل">جميع الصفوف ({students.length})</option>
                {GRADE_LEVELS.map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </select>
            </div>

            <div
              role="group"
              aria-label="تصفية حسب الصف الدراسي"
              className="hidden items-center gap-1 rounded-lg bg-slate-100 p-1 xl:flex"
            >
              <button
                type="button"
                onClick={() => onGradeFilterChange('الكل')}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  gradeFilter === 'الكل'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                الكل
              </button>
              {GRADE_LEVELS.map((grade) => (
                <button
                  key={grade}
                  type="button"
                  onClick={() => onGradeFilterChange(grade)}
                  className={`min-h-[36px] rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    gradeFilter === grade
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {grade.replace(' الابتدائي', '')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Summary bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
          <p className="tabular-nums">
            عرض{' '}
            <strong className="font-semibold text-slate-900">
              {filteredStudents.length}
            </strong>{' '}
            من أصل{' '}
            <strong className="font-semibold text-slate-900">
              {students.length}
            </strong>{' '}
            طالب
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="font-medium text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              إعادة ضبط البحث والتصفية
            </button>
          )}
        </div>
      </section>

      {/* Empty states vs Populated List */}
      {students.length === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            قائمة الطلاب فارغة حالياً
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            لم يتم تسجيل أي طالب بعد. أضف طالباً جديداً أو استعد البيانات
            التجريبية الافتراضية.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>إضافة طالب جديد</span>
            </button>
            <button
              type="button"
              onClick={onRequestResetSeed}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>استعادة البيانات التجريبية</span>
            </button>
          </div>
        </section>
      ) : filteredStudents.length === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            لا توجد نتائج مطابقة
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            لم يتم العثور على أي طالب يطابق عبارة البحث أو الصف المحدد.
          </p>
          <div className="mt-5">
            <button
              type="button"
              onClick={onClearFilters}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <span>مسح البحث والتصفية</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <th scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      الرقم المدرسي
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      اسم الطالب
                    </th>
                    <th scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      الصف والشعبة
                    </th>
                    <th scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      العمر
                    </th>
                    <th scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      رقم التواصل
                    </th>
                    <th scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      الحالة
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-left whitespace-nowrap">
                      الإجراءات
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredStudents.map((student) => (
                    <tr
                      key={student.id}
                      className="transition-colors hover:bg-slate-50/80"
                    >
                      <td className="px-4 py-3.5 font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                        {student.studentNumber}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-slate-900">
                          {student.fullName}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          ولي الأمر: {student.guardianName}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                        <span>{student.grade}</span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-600">شعبة {student.section}</span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700 tabular-nums whitespace-nowrap">
                        {student.age} سنة
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        <span dir="ltr" className="inline-block">
                          {student.guardianPhone}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                            student.status === 'منتظم'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {student.status === 'منتظم' ? (
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Clock className="h-4 w-4" aria-hidden="true" />
                          )}
                          <span>{student.status}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onEditStudent(student)}
                            aria-label={`تعديل بيانات ${student.fullName}`}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteStudent(student)}
                            aria-label={`حذف ${student.fullName}`}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>حذف</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="space-y-3 md:hidden">
            {filteredStudents.map((student) => (
              <article
                key={student.id}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-slate-900">
                      {student.fullName}
                    </h3>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                      <span className="font-mono tabular-nums">
                        #{student.studentNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{student.grade}</span>
                      <span aria-hidden="true">·</span>
                      <span>شعبة {student.section}</span>
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
                      student.status === 'منتظم'
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {student.status === 'منتظم' ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Clock className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{student.status}</span>
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <dt className="text-slate-500">ولي الأمر</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {student.guardianName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">العمر</dt>
                    <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
                      {student.age} سنة
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-500">رقم التواصل</dt>
                    <dd className="mt-0.5 font-mono font-medium text-slate-800 tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {student.guardianPhone}
                      </span>
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => onEditStudent(student)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Edit3 className="h-4 w-4" aria-hidden="true" />
                    <span>تعديل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteStudent(student)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>حذف</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

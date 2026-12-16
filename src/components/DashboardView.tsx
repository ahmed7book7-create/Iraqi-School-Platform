import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Plus,
  UserCheck,
  Users,
} from 'lucide-react';
import type { GradeLevel, SchoolStats, Student } from '../types/student';

interface DashboardViewProps {
  stats: SchoolStats;
  recentStudents: Student[];
  onOpenStudentsPage: (gradeFilter?: GradeLevel | 'الكل') => void;
  onOpenAddModal: () => void;
}

export function DashboardView({
  stats,
  recentStudents,
  onOpenStudentsPage,
  onOpenAddModal,
}: DashboardViewProps) {
  const maxGradeCount = Math.max(
    1,
    ...stats.gradeBreakdown.map((item) => item.count),
  );

  return (
    <div className="space-y-8">
      {/* Primary KPI Grid */}
      <section aria-label="ملخص إحصاءات المدرسة">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">
                إجمالي عدد الطلاب
              </span>
              <Users className="h-5 w-5 text-blue-700" aria-hidden="true" />
            </div>
            <p
              data-testid="total-students-count"
              className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums"
            >
              {stats.totalStudents}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              طالب مسجل في كافة الصفوف
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">
                الطلاب المنتظمون
              </span>
              <UserCheck className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
              {stats.activeCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {stats.totalStudents > 0
                ? `${Math.round((stats.activeCount / stats.totalStudents) * 100)}% من إجمالي المسجلين`
                : 'لا توجد سجلات حالياً'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">
                حالات مؤجلة
              </span>
              <Clock className="h-5 w-5 text-amber-600" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
              {stats.deferredCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              قيد المتابعة الإدارية
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">
                الصفوف النشطة
              </span>
              <BookOpen className="h-5 w-5 text-slate-700" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
              {stats.populatedGradesCount}
              <span className="mr-1 text-base font-normal text-slate-500">
                / 6
              </span>
            </p>
            <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
              {stats.totalStudents > 0
                ? `متوسط العمر ${stats.averageAge} سنة`
                : 'لم تسجل صفوف بعد'}
            </p>
          </div>
        </div>
      </section>

      {stats.totalStudents === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-lg font-semibold text-slate-900">
            لا يوجد طلاب مسجلون في النظام حالياً
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
            يمكنك البدء بإضافة أول طالب عبر النموذج، وسيتم حفظ البيانات تلقائياً
            في المتصفح للرجوع إليها لاحقاً.
          </p>
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>إضافة أول طالب</span>
            </button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Grade Distribution */}
          <section
            aria-label="توزيع الطلاب حسب الصف الدراسي"
            className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  توزيع الطلاب حسب الصف
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  اضغط على أي صف لعرض قائمة طلابه مباشرة
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStudentsPage('الكل')}
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap"
              >
                <span>إدارة الكل</span>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {stats.gradeBreakdown.map((item) => {
                const barWidth = Math.round((item.count / maxGradeCount) * 100);
                return (
                  <button
                    key={item.grade}
                    type="button"
                    onClick={() => onOpenStudentsPage(item.grade)}
                    className="group block w-full py-3 text-right transition-colors hover:bg-slate-50/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <span className="font-medium text-slate-800 group-hover:text-blue-700">
                        {item.grade}
                      </span>
                      <span className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                        <strong className="font-semibold text-slate-900">
                          {item.count}
                        </strong>
                        <span>طالب</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span>{item.percentage}%</span>
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-blue-700 transition-all duration-200"
                        style={{ width: `${item.count > 0 ? Math.max(barWidth, 6) : 0}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Recent Students */}
          <section
            aria-label="أحدث الطلاب المسجلين"
            className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  أحدث السجلات المضافة
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  آخر {recentStudents.length} طلاب في القائمة
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStudentsPage('الكل')}
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap"
              >
                <span>قائمة الطلاب</span>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <ul className="mt-3 divide-y divide-slate-100">
              {recentStudents.map((student) => (
                <li
                  key={student.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {student.fullName}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span>{student.grade}</span>
                      <span aria-hidden="true">·</span>
                      <span>شعبة {student.section}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        #{student.studentNumber}
                      </span>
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
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{student.status}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}

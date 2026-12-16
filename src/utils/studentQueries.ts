import {
  GRADE_LEVELS,
  type GradeLevel,
  type SchoolStats,
  type Student,
} from '../types/student';
import { normalizeArabic } from './arabicText';

export interface StudentFilterCriteria {
  searchQuery: string;
  gradeFilter: GradeLevel | 'الكل';
}

export function filterStudents(
  students: Student[],
  criteria: StudentFilterCriteria,
): Student[] {
  const normalizedQuery = normalizeArabic(criteria.searchQuery);

  return students.filter((student) => {
    const matchesGrade =
      criteria.gradeFilter === 'الكل' || student.grade === criteria.gradeFilter;

    if (!matchesGrade) {
      return false;
    }

    if (!normalizedQuery) {
      return true;
    }

    const haystackName = normalizeArabic(student.fullName);
    const haystackNumber = student.studentNumber.toLowerCase();
    const haystackGuardian = normalizeArabic(student.guardianName);

    return (
      haystackName.includes(normalizedQuery) ||
      haystackNumber.includes(normalizedQuery) ||
      haystackGuardian.includes(normalizedQuery)
    );
  });
}

export function computeSchoolStats(students: Student[]): SchoolStats {
  const totalStudents = students.length;
  const activeCount = students.filter((s) => s.status === 'منتظم').length;
  const deferredCount = students.filter((s) => s.status === 'مؤجل').length;

  const gradeCounts = new Map<GradeLevel, number>();
  for (const grade of GRADE_LEVELS) {
    gradeCounts.set(grade, 0);
  }
  for (const student of students) {
    gradeCounts.set(student.grade, (gradeCounts.get(student.grade) ?? 0) + 1);
  }

  const gradeBreakdown = GRADE_LEVELS.map((grade) => {
    const count = gradeCounts.get(grade) ?? 0;
    const percentage = totalStudents > 0 ? Math.round((count / totalStudents) * 100) : 0;
    return { grade, count, percentage };
  });

  const populatedGradesCount = gradeBreakdown.filter((item) => item.count > 0).length;
  const averageAge =
    totalStudents > 0
      ? Number(
          (students.reduce((sum, student) => sum + student.age, 0) / totalStudents).toFixed(1),
        )
      : 0;

  return {
    totalStudents,
    activeCount,
    deferredCount,
    populatedGradesCount,
    averageAge,
    gradeBreakdown,
  };
}

export const GRADE_LEVELS = [
  'الأول الابتدائي',
  'الثاني الابتدائي',
  'الثالث الابتدائي',
  'الرابع الابتدائي',
  'الخامس الابتدائي',
  'السادس الابتدائي',
] as const;

export type GradeLevel = (typeof GRADE_LEVELS)[number];

export const SECTIONS = ['أ', 'ب', 'ج'] as const;
export type SectionLetter = (typeof SECTIONS)[number];

export const STUDENT_STATUSES = ['منتظم', 'مؤجل'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export type NavPage = 'dashboard' | 'students';

export interface Student {
  id: string;
  studentNumber: string;
  fullName: string;
  grade: GradeLevel;
  section: SectionLetter;
  age: number;
  guardianName: string;
  guardianPhone: string;
  status: StudentStatus;
  enrolledAt: string;
  notes?: string;
}

export interface StudentFormInput {
  studentNumber: string;
  fullName: string;
  grade: GradeLevel;
  section: SectionLetter;
  age: string;
  guardianName: string;
  guardianPhone: string;
  status: StudentStatus;
  notes: string;
}

export type StudentValidationField =
  | 'studentNumber'
  | 'fullName'
  | 'grade'
  | 'section'
  | 'age'
  | 'guardianName'
  | 'guardianPhone'
  | 'notes';

export type ValidationErrors = Partial<Record<StudentValidationField, string>>;

export interface GradeBreakdownItem {
  grade: GradeLevel;
  count: number;
  percentage: number;
}

export interface SchoolStats {
  totalStudents: number;
  activeCount: number;
  deferredCount: number;
  populatedGradesCount: number;
  averageAge: number;
  gradeBreakdown: GradeBreakdownItem[];
}

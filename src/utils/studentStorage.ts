import { SEED_STUDENTS } from '../data/seedStudents';
import {
  GRADE_LEVELS,
  SECTIONS,
  STUDENT_STATUSES,
  type Student,
} from '../types/student';

export const STUDENTS_STORAGE_KEY = 'school_mini_students_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LoadStudentsResult {
  students: Student[];
  source: 'storage' | 'seed' | 'recovered';
  warning?: string;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isValidStudentRecord(item: unknown): item is Student {
  if (!item || typeof item !== 'object') {
    return false;
  }
  const record = item as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    record.id.trim().length > 0 &&
    typeof record.studentNumber === 'string' &&
    record.studentNumber.trim().length > 0 &&
    typeof record.fullName === 'string' &&
    record.fullName.trim().length >= 3 &&
    typeof record.grade === 'string' &&
    (GRADE_LEVELS as readonly string[]).includes(record.grade) &&
    typeof record.section === 'string' &&
    (SECTIONS as readonly string[]).includes(record.section) &&
    typeof record.age === 'number' &&
    Number.isInteger(record.age) &&
    record.age >= 5 &&
    record.age <= 20 &&
    typeof record.guardianName === 'string' &&
    typeof record.guardianPhone === 'string' &&
    typeof record.status === 'string' &&
    (STUDENT_STATUSES as readonly string[]).includes(record.status) &&
    typeof record.enrolledAt === 'string'
  );
}

export function loadStudents(storage: StorageLike | null = getBrowserStorage()): LoadStudentsResult {
  const clonedSeed = SEED_STUDENTS.map((s) => ({ ...s }));

  if (!storage) {
    return {
      students: clonedSeed,
      source: 'seed',
      warning: 'تعذر الوصول إلى التخزين المحلي في المتصفح؛ يتم عرض البيانات مؤقتاً في الذاكرة.',
    };
  }

  try {
    const raw = storage.getItem(STUDENTS_STORAGE_KEY);
    if (raw === null) {
      storage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(clonedSeed));
      return { students: clonedSeed, source: 'seed' };
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      storage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(clonedSeed));
      return {
        students: clonedSeed,
        source: 'recovered',
        warning: 'تم العثور على بيانات محفوظة غير صالحة، وتمت استعادة البيانات التجريبية الافتراضية.',
      };
    }

    const validStudents = parsed.filter(isValidStudentRecord);
    if (parsed.length > 0 && validStudents.length === 0) {
      storage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(clonedSeed));
      return {
        students: clonedSeed,
        source: 'recovered',
        warning: 'تعذر قراءة السجلات المحفوظة السابقة، وتمت استعادة البيانات التجريبية.',
      };
    }

    return { students: validStudents, source: 'storage' };
  } catch {
    try {
      storage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(clonedSeed));
    } catch {
      // Ignore secondary write failure
    }
    return {
      students: clonedSeed,
      source: 'recovered',
      warning: 'حدث خطأ أثناء قراءة البيانات المحفوظة محلياً، وتمت استعادة البيانات التجريبية.',
    };
  }
}

export function saveStudents(
  students: Student[],
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(students));
    return true;
  } catch {
    return false;
  }
}

export function resetToSeedStudents(
  storage: StorageLike | null = getBrowserStorage(),
): Student[] {
  const clonedSeed = SEED_STUDENTS.map((s) => ({ ...s }));
  saveStudents(clonedSeed, storage);
  return clonedSeed;
}

export function generateNextStudentNumber(students: Student[]): string {
  const numericCodes = students
    .map((student) => Number.parseInt(student.studentNumber.replace(/\D/g, ''), 10))
    .filter((num) => Number.isFinite(num) && num >= 2026000);

  const maxCode = numericCodes.length > 0 ? Math.max(...numericCodes) : 2026000;
  return String(maxCode + 1);
}

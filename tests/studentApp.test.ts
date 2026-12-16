import assert from 'node:assert/strict';
import test from 'node:test';
import { SEED_STUDENTS } from '../src/data/seedStudents';
import type { StudentFormInput } from '../src/types/student';
import { normalizeArabic } from '../src/utils/arabicText';
import { computeSchoolStats, filterStudents } from '../src/utils/studentQueries';
import {
  STUDENTS_STORAGE_KEY,
  generateNextStudentNumber,
  loadStudents,
  resetToSeedStudents,
  saveStudents,
  type StorageLike,
} from '../src/utils/studentStorage';
import { sanitizeStudentPayload, validateStudentInput } from '../src/utils/studentValidation';

class MemoryStorage implements StorageLike {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const VALID_INPUT: StudentFormInput = {
  studentNumber: '2026099',
  fullName: 'طارق عماد السبيعي',
  grade: 'الرابع الابتدائي',
  section: 'أ',
  age: '10',
  guardianName: 'عماد السبيعي',
  guardianPhone: '0500009999',
  status: 'منتظم',
  notes: 'طالب مجتهد',
};

test('normalizeArabic unifies alef, teh marbuta, and diacritics', () => {
  assert.equal(normalizeArabic('  أَحْمَدُ  '), 'احمد');
  assert.equal(normalizeArabic('سارة'), 'ساره');
  assert.equal(normalizeArabic('إبراهيم آل علي'), 'ابراهيم ال علي');
});

test('filterStudents filters accurately by Arabic name and grade level', () => {
  const byNameWithoutHamza = filterStudents(SEED_STUDENTS, {
    searchQuery: 'احمد',
    gradeFilter: 'الكل',
  });
  assert.equal(byNameWithoutHamza.length, 1);
  assert.equal(byNameWithoutHamza[0]?.fullName, 'أحمد سامي المنصور');

  const byGradeOnly = filterStudents(SEED_STUDENTS, {
    searchQuery: '',
    gradeFilter: 'الثالث الابتدائي',
  });
  assert.equal(byGradeOnly.length, 2);

  const byGradeAndName = filterStudents(SEED_STUDENTS, {
    searchQuery: 'لينا',
    gradeFilter: 'الثالث الابتدائي',
  });
  assert.equal(byGradeAndName.length, 1);
  assert.equal(byGradeAndName[0]?.studentNumber, '2026006');

  const mismatchCombination = filterStudents(SEED_STUDENTS, {
    searchQuery: 'لينا',
    gradeFilter: 'الأول الابتدائي',
  });
  assert.equal(mismatchCombination.length, 0);
});

test('validateStudentInput accepts valid input and rejects invalid or duplicate fields', () => {
  const validErrors = validateStudentInput(VALID_INPUT, SEED_STUDENTS);
  assert.deepEqual(validErrors, {});

  const invalidErrors = validateStudentInput(
    {
      studentNumber: '2026001',
      fullName: 'أ1',
      grade: 'الأول الابتدائي',
      section: 'أ',
      age: '25',
      guardianName: 'ب',
      guardianPhone: '123',
      status: 'منتظم',
      notes: '',
    },
    SEED_STUDENTS,
  );

  assert.ok(invalidErrors.fullName);
  assert.ok(invalidErrors.studentNumber);
  assert.ok(invalidErrors.age);
  assert.ok(invalidErrors.guardianName);
  assert.ok(invalidErrors.guardianPhone);

  // Editing an existing student with their own studentNumber should succeed
  const editSelfErrors = validateStudentInput(
    {
      ...VALID_INPUT,
      studentNumber: SEED_STUDENTS[0].studentNumber,
    },
    SEED_STUDENTS,
    SEED_STUDENTS[0].id,
  );
  assert.equal(editSelfErrors.studentNumber, undefined);
});

test('localStorage persistence saves, reloads, respects empty state, and recovers from corruption', () => {
  const storage = new MemoryStorage();

  // First load initializes seed data
  const initialLoad = loadStudents(storage);
  assert.equal(initialLoad.source, 'seed');
  assert.equal(initialLoad.students.length, SEED_STUDENTS.length);

  // Add a student, save, and reload from a fresh loadStudents call
  const newStudent = sanitizeStudentPayload(VALID_INPUT);
  const updatedList = [newStudent, ...initialLoad.students];
  assert.equal(saveStudents(updatedList, storage), true);

  const reloaded = loadStudents(storage);
  assert.equal(reloaded.source, 'storage');
  assert.equal(reloaded.students.length, SEED_STUDENTS.length + 1);
  assert.equal(reloaded.students[0]?.fullName, 'طارق عماد السبيعي');

  // Edit existing student and confirm update persists
  const editedList = reloaded.students.map((s) =>
    s.id === newStudent.id ? { ...s, grade: 'الخامس الابتدائي' as const } : s,
  );
  saveStudents(editedList, storage);
  const afterEdit = loadStudents(storage);
  assert.equal(afterEdit.students[0]?.grade, 'الخامس الابتدائي');

  // Delete all students -> empty array must stay empty on reload (not re-seed)
  saveStudents([], storage);
  const afterClear = loadStudents(storage);
  assert.equal(afterClear.source, 'storage');
  assert.equal(afterClear.students.length, 0);

  // Corrupted JSON falls back cleanly without crashing
  storage.setItem(STUDENTS_STORAGE_KEY, '{invalid-json');
  const recovered = loadStudents(storage);
  assert.equal(recovered.source, 'recovered');
  assert.equal(recovered.students.length, SEED_STUDENTS.length);
  assert.ok(recovered.warning);

  // Reset restores seed count
  const reset = resetToSeedStudents(storage);
  assert.equal(reset.length, SEED_STUDENTS.length);
});

test('computeSchoolStats and generateNextStudentNumber compute accurate metrics', () => {
  const stats = computeSchoolStats(SEED_STUDENTS);
  assert.equal(stats.totalStudents, 12);
  assert.equal(stats.activeCount, 10);
  assert.equal(stats.deferredCount, 2);
  assert.equal(stats.populatedGradesCount, 6);
  assert.equal(stats.gradeBreakdown.length, 6);
  assert.equal(stats.gradeBreakdown[0]?.count, 2);

  const nextCode = generateNextStudentNumber(SEED_STUDENTS);
  assert.equal(nextCode, '2026013');
});

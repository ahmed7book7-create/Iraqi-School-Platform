import {
  GRADE_LEVELS,
  SECTIONS,
  STUDENT_STATUSES,
  type Student,
  type StudentFormInput,
  type ValidationErrors,
} from '../types/student';

const NAME_ALLOWED_REGEX = /^[\u0600-\u06FFa-zA-Z\s'-]+$/;
const STUDENT_NUMBER_REGEX = /^[A-Za-z0-9-]{4,16}$/;
const PHONE_DIGITS_REGEX = /^[0-9+\-\s()]{8,18}$/;

export function validateStudentInput(
  input: StudentFormInput,
  existingStudents: Student[],
  editingStudentId?: string,
): ValidationErrors {
  const errors: ValidationErrors = {};

  const fullName = input.fullName.trim().replace(/\s+/g, ' ');
  if (!fullName) {
    errors.fullName = 'الاسم الكامل مطلوب.';
  } else if (fullName.length < 3) {
    errors.fullName = 'يجب أن يتكون الاسم من 3 أحرف على الأقل.';
  } else if (fullName.length > 80) {
    errors.fullName = 'يجب ألا يتجاوز الاسم 80 حرفاً.';
  } else if (!NAME_ALLOWED_REGEX.test(fullName)) {
    errors.fullName = 'الاسم يجب أن يحتوي على حروف فقط دون أرقام أو رموز.';
  }

  const studentNumber = input.studentNumber.trim();
  if (!studentNumber) {
    errors.studentNumber = 'الرقم المدرسي مطلوب.';
  } else if (!STUDENT_NUMBER_REGEX.test(studentNumber)) {
    errors.studentNumber = 'الرقم المدرسي يجب أن يكون من 4 إلى 16 خانة (أرقام أو حروف إنجليزية).';
  } else {
    const duplicate = existingStudents.some(
      (student) =>
        student.id !== editingStudentId &&
        student.studentNumber.trim().toLowerCase() === studentNumber.toLowerCase(),
    );
    if (duplicate) {
      errors.studentNumber = 'هذا الرقم المدرسي مسجل لطالب آخر بالفعل.';
    }
  }

  if (!GRADE_LEVELS.includes(input.grade)) {
    errors.grade = 'يرجى اختيار صف دراسي صحيح.';
  }

  if (!SECTIONS.includes(input.section)) {
    errors.section = 'يرجى اختيار شعبة صحيحة.';
  }

  const parsedAge = Number(input.age.trim());
  if (!input.age.trim()) {
    errors.age = 'العمر مطلوب.';
  } else if (!Number.isInteger(parsedAge) || parsedAge < 5 || parsedAge > 20) {
    errors.age = 'العمر يجب أن يكون رقماً صحيحاً بين 5 و 20 عاماً.';
  }

  const guardianName = input.guardianName.trim().replace(/\s+/g, ' ');
  if (!guardianName) {
    errors.guardianName = 'اسم ولي الأمر مطلوب.';
  } else if (guardianName.length < 3) {
    errors.guardianName = 'اسم ولي الأمر يجب أن يكون 3 أحرف على الأقل.';
  } else if (guardianName.length > 80) {
    errors.guardianName = 'اسم ولي الأمر يجب ألا يتجاوز 80 حرفاً.';
  } else if (!NAME_ALLOWED_REGEX.test(guardianName)) {
    errors.guardianName = 'اسم ولي الأمر يجب أن يحتوي على حروف فقط.';
  }

  const guardianPhone = input.guardianPhone.trim();
  const digitsOnly = guardianPhone.replace(/\D/g, '');
  if (!guardianPhone) {
    errors.guardianPhone = 'رقم التواصل مطلوب.';
  } else if (!PHONE_DIGITS_REGEX.test(guardianPhone) || digitsOnly.length < 8 || digitsOnly.length > 15) {
    errors.guardianPhone = 'أدخل رقم تواصل صالحاً من 8 إلى 15 رقماً.';
  }

  if (input.notes.trim().length > 200) {
    errors.notes = 'الملاحظات يجب ألا تتجاوز 200 حرف.';
  }

  return errors;
}

export function sanitizeStudentPayload(
  input: StudentFormInput,
  existingStudent?: Student,
): Student {
  const today = new Date().toISOString().slice(0, 10);
  const status = STUDENT_STATUSES.includes(input.status) ? input.status : 'منتظم';
  const notes = input.notes.trim();

  return {
    id:
      existingStudent?.id ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `stu-${crypto.randomUUID().slice(0, 8)}`
        : `stu-${Date.now()}-${Math.floor(Math.random() * 1000)}`),
    studentNumber: input.studentNumber.trim(),
    fullName: input.fullName.trim().replace(/\s+/g, ' '),
    grade: input.grade,
    section: input.section,
    age: Number(input.age.trim()),
    guardianName: input.guardianName.trim().replace(/\s+/g, ' '),
    guardianPhone: input.guardianPhone.trim(),
    status,
    enrolledAt: existingStudent?.enrolledAt ?? today,
    ...(notes ? { notes } : {}),
  };
}

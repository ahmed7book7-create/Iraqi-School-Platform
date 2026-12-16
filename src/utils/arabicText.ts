const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670]/g;

/**
 * توحيد النص العربي لتسهيل البحث المطابق بغض النظر عن الهمزات والتشكيل والتاء المربوطة.
 */
export function normalizeArabic(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

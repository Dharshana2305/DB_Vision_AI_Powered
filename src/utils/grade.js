/** "A - Excellent" -> "A": the grade is always shown as a single character. */
export const gradeLetter = grade => String(grade || 'A').trim().charAt(0).toUpperCase();

export class PIIMasker {
  static emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  static phoneRegex = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;
  static ssnRegex = /\b\d{3}-\d{2}-\d{4}\b/g;
  static creditCardRegex = /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|6(?:011|5[0-9]{2})[0-9]{12})\b/g;

  /**
   * Scans text and replaces PII tokens with safe placeholders
   */
  static mask(text) {
    if (!text || typeof text !== 'string') {
      return { maskedText: text || '', tokenMap: {}, redactionCount: 0 };
    }

    const tokenMap = {};
    let redactionCount = 0;

    let emailIdx = 1;
    let phoneIdx = 1;
    let ssnIdx = 1;
    let cardIdx = 1;

    let maskedText = text;

    maskedText = maskedText.replace(this.creditCardRegex, match => {
      const token = `[CREDIT_CARD_${String(cardIdx++).padStart(3, '0')}]`;
      tokenMap[token] = match;
      redactionCount++;
      return token;
    });

    maskedText = maskedText.replace(this.ssnRegex, match => {
      const token = `[GOV_ID_${String(ssnIdx++).padStart(3, '0')}]`;
      tokenMap[token] = match;
      redactionCount++;
      return token;
    });

    maskedText = maskedText.replace(this.emailRegex, match => {
      const token = `[EMAIL_${String(emailIdx++).padStart(3, '0')}]`;
      tokenMap[token] = match;
      redactionCount++;
      return token;
    });

    maskedText = maskedText.replace(this.phoneRegex, match => {
      const token = `[PHONE_${String(phoneIdx++).padStart(3, '0')}]`;
      tokenMap[token] = match;
      redactionCount++;
      return token;
    });

    return { maskedText, tokenMap, redactionCount };
  }

  /**
   * Masks sensitive fields in a schema or sample row object
   */
  static maskObject(obj) {
    if (!obj) return obj;
    const jsonStr = JSON.stringify(obj);
    const { maskedText } = this.mask(jsonStr);
    try {
      return JSON.parse(maskedText);
    } catch {
      return obj;
    }
  }
}

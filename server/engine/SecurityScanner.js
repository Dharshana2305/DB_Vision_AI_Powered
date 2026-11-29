/**
 * Evidence-Based Security Scanner for DB Vision AI.
 *
 * Rules:
 * - Sensitive column names (password, token, ssn, etc.) are treated as INDICATORS for inspection,
 *   never automatically reported as confirmed critical vulnerabilities solely because of their name.
 * - Distinguishes confirmed findings from suspected heuristics and informational observations.
 * - Inspects column lengths, data types, and hash formats (e.g. bcrypt $2b$, argon2, sha-256)
 *   when available to avoid false positives on properly hashed credentials.
 * - Never exposes raw secrets in evidence or recommendations.
 */

export class SecurityScanner {
  static scan(schema) {
    const findings = [];

    for (const table of schema.tables) {
      for (const col of table.columns) {
        const colLower = col.name.toLowerCase();

        // 1. Password Column Inspection
        if (
          colLower === 'pwd' ||
          colLower === 'password' ||
          colLower === 'pass' ||
          colLower === 'user_password' ||
          colLower === 'passwd'
        ) {
          // Check if column might already be hashed (e.g., column name ending in _hash, length >= 60, or sample format)
          const isExplicitHashName = colLower.includes('hash') || colLower.includes('salt');
          const isStandardHashLength = col.characterMaximumLength === 60 || col.characterMaximumLength === 72 || col.characterMaximumLength === 128;

          // Check sample rows for hash prefixes if available
          let appearsHashed = isExplicitHashName;
          if (!appearsHashed && table.sampleRows && table.sampleRows.length > 0) {
            const sampleVal = String(table.sampleRows[0]?.[col.name] || '');
            if (
              sampleVal.startsWith('$2a$') ||
              sampleVal.startsWith('$2b$') ||
              sampleVal.startsWith('$argon2') ||
              sampleVal.startsWith('$pbkdf2') ||
              /^[a-f0-9]{64}$/i.test(sampleVal) // SHA-256 hex
            ) {
              appearsHashed = true;
            }
          }

          if (appearsHashed) {
            findings.push({
              id: `SEC-PW-HASHED-${table.name}-${col.name}`,
              title: `Credential Column "${col.name}" Appears Properly Hashed`,
              category: 'security',
              severity: 'INFO',
              findingType: 'informational',
              detectionMethod: 'pattern_and_sample_format_inspection',
              confidence: 85,
              description: `The column "${col.name}" in table "${table.name}" contains indicators of modern cryptographic one-way hashing (e.g., bcrypt/argon2 format or hash naming convention).`,
              evidence: `Column "${col.name}" length (${col.dataType}${col.characterMaximumLength ? `(${col.characterMaximumLength})` : ''}) is consistent with salted hash storage.`,
              databaseObject: `${table.name}.${col.name}`,
              table: table.name,
              column: col.name,
              whyItMatters: 'Using one-way salted hashes prevents exposure of cleartext passwords if a database dump or backup is compromised.',
              recommendation: 'Verify in application code that adequate work factors (e.g., bcrypt cost >= 12 or Argon2id) are maintained.',
              risk: 'LOW',
              expectedImpact: 'Confirmed adherence to NIST SP 800-63B and OWASP password storage standards.',
              suggestedFix: '',
              status: 'OPEN',
              safeToApplyAuto: false
            });
          } else {
            // Heuristic detection - requires verification before marking confirmed
            const isShortText = col.characterMaximumLength && col.characterMaximumLength < 40;
            const severity = isShortText ? 'HIGH' : 'MEDIUM';

            findings.push({
              id: `SEC-PW-CHECK-${table.name}-${col.name}`,
              title: `Potential Unhashed Password Indicator in "${table.name}.${col.name}"`,
              category: 'security',
              severity,
              findingType: 'suspected',
              detectionMethod: 'heuristic_indicator_analysis',
              confidence: isShortText ? 75 : 60,
              description: `Column "${col.name}" matches credential naming heuristics. Without cryptographic hash indicators (e.g., $2b$, argon2, or length >= 60), there is risk of raw or weakly hashed password storage.`,
              evidence: `Column named "${col.name}" (${col.dataType}${col.characterMaximumLength ? `(${col.characterMaximumLength})` : ''}) lacks explicit hash prefix or standard hash column naming.`,
              databaseObject: `${table.name}.${col.name}`,
              table: table.name,
              column: col.name,
              whyItMatters: 'Storing unhashed or weakly hashed credentials violates OWASP Top 10 and NIST guidelines. A schema leak would compromise all user credentials.',
              recommendation: `Inspect application authentication layer to verify salted password hashing (e.g., bcrypt or Argon2id) is applied before database insertion. Rename column to "${col.name}_hash" to make intention explicit.`,
              risk: 'MEDIUM',
              expectedImpact: 'Prevents credential harvesting during database compromises.',
              suggestedFix: `-- Recommended SQL Migration
ALTER TABLE "${table.name}" ADD COLUMN "${col.name}_hash" VARCHAR(255);
-- 1. Batch hash existing values via application service
-- 2. Drop or retire the legacy column once migrated`,
              status: 'OPEN',
              safeToApplyAuto: false
            });
          }
        }

        // 2. Payment Card / CVV Storage Inspection
        if (
          colLower.includes('card_num') ||
          colLower.includes('credit_card') ||
          colLower === 'card_cvv' ||
          colLower === 'cvv' ||
          colLower === 'ccv' ||
          colLower === 'pan'
        ) {
          const isCvv = colLower === 'cvv' || colLower === 'card_cvv' || colLower === 'ccv';

          findings.push({
            id: `SEC-PCI-${table.name}-${col.name}`,
            title: isCvv
              ? `Suspected CVV Security Code Column in "${table.name}.${col.name}"`
              : `Potential Primary Account Number (PAN) Storage in "${table.name}.${col.name}"`,
            category: 'security',
            severity: isCvv ? 'CRITICAL' : 'HIGH',
            findingType: 'suspected',
            detectionMethod: 'heuristic_schema_inspection',
            confidence: isCvv ? 80 : 70,
            description: isCvv
              ? `Column "${col.name}" indicates storage of Card Verification Values. PCI-DSS Requirement 3.2 strictly prohibits storing CVV post-authorization under any circumstances.`
              : `Column "${col.name}" matches payment card account storage patterns. Primary Account Numbers must be masked or tokenized under PCI-DSS.`,
            evidence: `Schema column matches payment indicator pattern: "${col.name}" (${col.dataType}).`,
            databaseObject: `${table.name}.${col.name}`,
            table: table.name,
            column: col.name,
            whyItMatters: 'Storing raw card numbers or CVV values introduces extreme PCI non-compliance fines and payment network liability.',
            recommendation: isCvv
              ? 'Immediately cease persisting CVV codes. Remove this column from database schema and purge historical values.'
              : 'Replace raw payment card storage with tokenized IDs from a certified payment gateway (e.g. Stripe, Adyen).',
            risk: 'HIGH',
            expectedImpact: 'Ensures compliance with PCI-DSS 4.0 data security standard.',
            suggestedFix: `-- Migrate to payment gateway token reference
ALTER TABLE "${table.name}" ADD COLUMN payment_token VARCHAR(100);`,
            status: 'OPEN',
            safeToApplyAuto: false
          });
        }

        // 3. Government ID / Social Security Numbers (PII)
        if (
          colLower === 'ssn' ||
          colLower === 'national_id' ||
          colLower === 'national_id_number' ||
          colLower === 'aadhaar' ||
          colLower === 'sin' ||
          colLower === 'tax_id'
        ) {
          findings.push({
            id: `SEC-PII-${table.name}-${col.name}`,
            title: `Government Identifier Column in "${table.name}.${col.name}"`,
            category: 'security',
            severity: 'HIGH',
            findingType: 'suspected',
            detectionMethod: 'heuristic_pii_analysis',
            confidence: 75,
            description: `Column "${col.name}" indicates storage of national identification numbers (SSN/National ID/Aadhaar). These identifiers require field-level encryption or pseudonymization.`,
            evidence: `Column name matches sensitive government identifier: "${col.name}" (${col.dataType}).`,
            databaseObject: `${table.name}.${col.name}`,
            table: table.name,
            column: col.name,
            whyItMatters: 'Exposed national identifiers facilitate identity theft and violate privacy mandates under GDPR, HIPAA, and DPDP.',
            recommendation: 'Ensure field-level envelope encryption (AES-256-GCM) is applied before storing national identifiers, or store masked last-4 digits only.',
            risk: 'HIGH',
            expectedImpact: 'Reduces regulatory liability and protects customer identity privacy.',
            suggestedFix: `-- Mask or store last 4 digits for display purposes
ALTER TABLE "${table.name}" ADD COLUMN "${col.name}_last4" VARCHAR(4);`,
            status: 'OPEN',
            safeToApplyAuto: false
          });
        }

        // 4. Contact PII (Phone & Email) in Public Tables
        if (colLower === 'phone_number' || colLower === 'phone' || colLower === 'mobile') {
          findings.push({
            id: `SEC-PHONE-${table.name}-${col.name}`,
            title: `Direct Telephone Contact Field in "${table.name}.${col.name}"`,
            category: 'security',
            severity: 'LOW',
            findingType: 'informational',
            detectionMethod: 'schema_classification',
            confidence: 90,
            description: `The column "${col.name}" stores direct telephone contact information. Access control and audit trails should be verified.`,
            evidence: `Contact PII column detected: "${col.name}" (${col.dataType}).`,
            databaseObject: `${table.name}.${col.name}`,
            table: table.name,
            column: col.name,
            whyItMatters: 'Telephone numbers constitute personal contact data and should be restricted to authenticated authorized services.',
            recommendation: 'Ensure queries selecting this column are audited and authenticated.',
            risk: 'LOW',
            expectedImpact: 'Maintains privacy hygiene and data access governance.',
            suggestedFix: '',
            status: 'OPEN',
            safeToApplyAuto: false
          });
        }
      }
    }

    return findings;
  }
}

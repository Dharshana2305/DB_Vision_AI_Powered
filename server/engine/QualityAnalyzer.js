/**
 * Data Quality Analyzer for DB Vision AI.
 * Inspects null rates, invalid syntax formats, and data anomalies using safe bounded sampling.
 */

export class QualityAnalyzer {
  static analyze(schema, tableProfiles) {
    const findings = [];

    for (const table of schema.tables) {
      const profile = tableProfiles?.[table.name];
      if (!profile || profile.totalRows === 0) continue;

      const totalRows = profile.totalRows;

      // 1. High NULL Percentage Check (> 40% NULL)
      for (const [colName, nullCount] of Object.entries(profile.nullCounts || {})) {
        if (
          colName.endsWith('_hash') ||
          colName.endsWith('_last4') ||
          colName === 'payment_token' ||
          colName.startsWith('_') ||
          colName === 'rowid'
        ) {
          continue;
        }

        const nullPct = Math.round((nullCount / totalRows) * 100);
        if (nullPct >= 40 && totalRows >= 5) {
          findings.push({
            id: `QUAL-NULL-${table.name}-${colName}`,
            title: `High NULL Rate (${nullPct}%) in "${table.name}.${colName}"`,
            category: 'quality',
            severity: nullPct >= 70 ? 'MEDIUM' : 'LOW',
            findingType: 'confirmed',
            detectionMethod: 'data_profiling_count',
            description: `Column "${colName}" in table "${table.name}" has ${nullCount} of ${totalRows} sampled rows containing NULL values (${nullPct}% empty).`,
            evidence: `NULL count: ${nullCount} / ${totalRows} rows (${nullPct}%)`,
            databaseObject: `${table.name}.${colName}`,
            table: table.name,
            column: colName,
            whyItMatters: 'Extremely sparse columns waste storage and can complicate queries requiring COALESCE or IS NOT NULL guards.',
            recommendation: 'Evaluate whether this attribute is truly essential for all rows or should be extracted to a separate extension table.',
            confidence: 95,
            risk: 'LOW',
            expectedImpact: 'Improves table density and avoids sparse column overhead.',
            suggestedFix: `CREATE VIEW IF NOT EXISTS "v_${table.name}_${colName}_active" AS SELECT * FROM "${table.name}" WHERE "${colName}" IS NOT NULL;`,
            rollbackSql: `DROP VIEW IF EXISTS "v_${table.name}_${colName}_active";`,
            status: 'OPEN',
            safeToApplyAuto: true
          });
        }
      }

      // 2. Email Format Validation on Sample Rows
      const emailCol = table.columns.find(c => c.name.toLowerCase().includes('email'));
      if (emailCol && profile.sampleRows && profile.sampleRows.length > 0) {
        const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
        const invalidEmails = [];

        for (const row of profile.sampleRows) {
          const val = row[emailCol.name];
          if (val && typeof val === 'string' && !emailRegex.test(val)) {
            invalidEmails.push(val);
          }
        }

        if (invalidEmails.length > 0) {
          findings.push({
            id: `QUAL-EMAIL-REGEX-${table.name}-${emailCol.name}`,
            title: `Malformed Email Address Values in "${table.name}.${emailCol.name}"`,
            category: 'quality',
            severity: 'HIGH',
            findingType: 'confirmed',
            detectionMethod: 'sample_value_regex_validation',
            description: `Data sampling identified ${invalidEmails.length} record(s) with syntactically invalid email addresses in "${table.name}.${emailCol.name}".`,
            evidence: `Sample malformed values detected (e.g. invalid syntax or missing domain).`,
            databaseObject: `${table.name}.${emailCol.name}`,
            table: table.name,
            column: emailCol.name,
            whyItMatters: 'Invalid emails cause failed transaction receipts, undelivered notifications, and bad master data quality.',
            recommendation: `Add a CHECK constraint or validation trigger ensuring email contains valid '@' and domain parts. Clean existing records.`,
            confidence: 95,
            risk: 'MEDIUM',
            expectedImpact: 'Guarantees reliable user communication and clean customer master records.',
            suggestedFix: `CREATE VIEW IF NOT EXISTS "v_${table.name}_valid_emails" AS SELECT * FROM "${table.name}" WHERE "${emailCol.name}" LIKE '%@%.%';`,
            status: 'OPEN',
            safeToApplyAuto: true
          });
        }
      }

      // 3. Phone Format Inconsistency Check
      const phoneCol = table.columns.find(c => c.name.toLowerCase().includes('phone') || c.name.toLowerCase().includes('mobile'));
      if (phoneCol && profile.sampleRows && profile.sampleRows.length > 2) {
        const phoneFormats = [];
        for (const row of profile.sampleRows) {
          const val = row[phoneCol.name];
          if (val && typeof val === 'string') {
            if (val.startsWith('+')) phoneFormats.push('E.164 (international)');
            else if (val.includes('-')) phoneFormats.push('Dashed local');
            else if (/^\d+$/.test(val)) phoneFormats.push('Raw digits');
          }
        }

        const uniqueFormats = Array.from(new Set(phoneFormats));
        if (uniqueFormats.length > 1) {
          findings.push({
            id: `QUAL-PHONE-FMT-${table.name}-${phoneCol.name}`,
            title: `Inconsistent Phone Number Formats in "${table.name}.${phoneCol.name}"`,
            category: 'quality',
            severity: 'LOW',
            findingType: 'suspected',
            detectionMethod: 'sample_format_distribution',
            description: `Phone numbers are stored in conflicting notations: ${uniqueFormats.join(', ')}.`,
            evidence: `Found multiple formats (${uniqueFormats.join(', ')}) in table sample.`,
            databaseObject: `${table.name}.${phoneCol.name}`,
            table: table.name,
            column: phoneCol.name,
            whyItMatters: 'Lack of canonical formatting (e.g. E.164 +1234567890) breaks SMS dispatch gateways and complicates deduplication.',
            recommendation: 'Standardize phone numbers to E.164 international standard format before inserting.',
            confidence: 88,
            risk: 'LOW',
            expectedImpact: 'Enables dependable SMS gateway delivery and accurate entity deduplication.',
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

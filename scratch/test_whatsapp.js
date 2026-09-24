'use strict';
const { formatWaNumber, isInQuietHours } = require('../services/whatsapp');

// Test 1: Number Formatter
console.log('--- Test 1: formatWaNumber ---');
const testNumbers = [
  '9876543210',          // 10 digits -> prepends 91
  '+919876543210',       // with +91 -> keeps only digits
  '91 98765-43210',      // with spaces/dashes -> cleans
  'invalid_number',      // invalid -> empty
];

testNumbers.forEach(n => {
  console.log(`Original: "${n}" => Formatted: "${formatWaNumber(n)}"`);
});

// Test 2: Quiet Hours Check
console.log('\n--- Test 2: isInQuietHours ---');
const quietTests = [
  // Current, Start, End, Expected
  { h: 23, s: 22, e: 8, exp: true },   // Over midnight, current 23:00 -> Quiet (between 22:00 and 8:00)
  { h: 4, s: 22, e: 8, exp: true },    // Over midnight, current 4:00 -> Quiet
  { h: 10, s: 22, e: 8, exp: false },  // Over midnight, current 10:00 -> Not Quiet
  { h: 14, s: 13, e: 17, exp: true },  // Day quiet, current 14:00 -> Quiet (between 13:00 and 17:00)
  { h: 12, s: 13, e: 17, exp: false }, // Day quiet, current 12:00 -> Not Quiet
  { h: 22, s: 22, e: 22, exp: false }, // Same start/end -> Not Quiet
];

quietTests.forEach(({ h, s, e, exp }) => {
  const result = isInQuietHours(h, s, e);
  const status = result === exp ? 'PASS' : 'FAIL';
  console.log(`[${status}] Current: ${h}h, Quiet: ${s}h to ${e}h. Result: ${result}. Expected: ${exp}`);
});

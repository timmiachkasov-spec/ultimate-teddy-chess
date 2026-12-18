// v6 keeps the c3 uncertainty safeguard without an automatic third search.
// Published v5 timing/boundary reports remain historical in docs/validation.
import { verifyReviewPerformance } from './verify-review-performance.mjs';

const output = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
  ?? 'docs/validation/c3-quick-review-v6-results.json';
await verifyReviewPerformance({ scope: 'c3', output });

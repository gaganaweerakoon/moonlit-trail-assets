import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

// Polyfill URL.createObjectURL / revokeObjectURL for jsdom preview tests
if (typeof URL.createObjectURL !== 'function') {
  let counter = 0;
  URL.createObjectURL = () => `blob:test-object-url-${++counter}`;
}
if (typeof URL.revokeObjectURL !== 'function') {
  URL.revokeObjectURL = () => {};
}

import { describe, expect, it } from 'vitest';
import { withHiddenImports } from './runtime';

describe('the imports a script needs', () => {
  it('include pandas when it calls to_pandas, which imports it out of sight', () => {
    expect(withHiddenImports('df = table("t").to_pandas()')).toBe('df = table("t").to_pandas()\nimport pandas');
    expect(withHiddenImports('import numpy as np')).toBe('import numpy as np');
  });
});

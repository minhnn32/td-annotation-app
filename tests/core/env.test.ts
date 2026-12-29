import { expect, it } from 'vitest';
import { setEnv } from '../env';

it('puts back a variable that was set, and one that was not', () => {
  delete process.env.TDA_TEST_ENV;
  const unset = setEnv('TDA_TEST_ENV', 'a');
  const back = setEnv('TDA_TEST_ENV', 'b');
  expect(process.env.TDA_TEST_ENV).toBe('b');
  back();
  expect(process.env.TDA_TEST_ENV).toBe('a');
  unset();
  expect('TDA_TEST_ENV' in process.env).toBe(false);
});

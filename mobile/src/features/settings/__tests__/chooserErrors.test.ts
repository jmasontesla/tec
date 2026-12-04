import { chooserAlreadyOpen } from '../chooserErrors';

describe('chooserAlreadyOpen', () => {
  test('recognises the error iOS and Android give for a second file chooser', () => {
    // What expo-document-picker rejects with while a chooser is already open.
    const coded = Object.assign(new Error('Different document picking in progress. Await other document picking first.'), {
      code: 'ERR_PICKING_IN_PROGRESS',
    });
    expect(chooserAlreadyOpen(coded)).toBe(true);
    // The code alone, or the message alone, is enough.
    expect(chooserAlreadyOpen({ code: 'ERR_PICKING_IN_PROGRESS' })).toBe(true);
    expect(chooserAlreadyOpen(new Error('Different document picking in progress. Await other document picking first'))).toBe(true);
  });

  test('leaves real problems to be reported', () => {
    expect(chooserAlreadyOpen(new Error('The file could not be read.'))).toBe(false);
    expect(chooserAlreadyOpen(Object.assign(new Error('No permission'), { code: 'ERR_FILE_NOT_READABLE' }))).toBe(false);
    expect(chooserAlreadyOpen('picking in progress')).toBe(false);
    expect(chooserAlreadyOpen(null)).toBe(false);
    expect(chooserAlreadyOpen(undefined)).toBe(false);
  });
});

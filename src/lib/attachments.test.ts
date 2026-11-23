import { describe, expect, it } from 'vitest';
import { splitAttachmentBlock } from './attachments';

const BLOCK =
  '\n\nAttached files, relative to your workspace. Read them with read_file rather than guessing:\n' +
  '- run.log (2048 bytes) at uploads/4b1c/run.log';

describe('splitAttachmentBlock', () => {
  it('leaves a normal message alone', () => {
    expect(splitAttachmentBlock('Check the log')).toEqual({
      text: 'Check the log',
      files: [],
    });
  });

  it('separates the typed text from one generated file line', () => {
    expect(splitAttachmentBlock(`Check the log${BLOCK}`)).toEqual({
      text: 'Check the log',
      files: [{ name: 'run.log', size: 2048, path: 'uploads/4b1c/run.log' }],
    });
  });

  it('reads several files and keeps their order', () => {
    const two =
      '\n\nAttached files, relative to your workspace. Read them with read_file rather than guessing:\n' +
      '- a.txt (1 bytes) at uploads/x/a.txt\n' +
      '- b c.pdf (120000 bytes) at uploads/x/b c.pdf';
    const result = splitAttachmentBlock(`Compare these${two}`);
    expect(result.text).toBe('Compare these');
    expect(result.files.map((file) => file.name)).toEqual(['a.txt', 'b c.pdf']);
    expect(result.files[1].size).toBe(120_000);
  });

  it('still parses when the instruction sentence after the colon changes', () => {
    const changed =
      '\n\nAttached files, relative to your workspace. Use the paths given:\n' +
      '- a.txt (1 bytes) at uploads/x/a.txt';
    expect(splitAttachmentBlock(`Look${changed}`).text).toBe('Look');
  });

  it('keeps the message whole when a line is not a generated file line', () => {
    const broken =
      '\n\nAttached files, relative to your workspace. Read them with read_file rather than guessing:\n' +
      '- not a file line';
    expect(splitAttachmentBlock(`Look${broken}`)).toEqual({
      text: `Look${broken}`,
      files: [],
    });
  });

  it('keeps the message whole when a path escapes uploads', () => {
    const escape =
      '\n\nAttached files, relative to your workspace. Read them with read_file rather than guessing:\n' +
      '- secret.txt (10 bytes) at uploads/../../secret.txt';
    expect(splitAttachmentBlock(`Look${escape}`).files).toEqual([]);
  });

  it('keeps the message whole when the intro appears mid-sentence', () => {
    const content = `We should change the line "Attached files, relative to your workspace."`;
    expect(splitAttachmentBlock(content).text).toBe(content);
  });

  it('keeps blank lines inside the message and trims the joined edges', () => {
    const result = splitAttachmentBlock(`First\n\nSecond\n${BLOCK}`);
    expect(result.text).toBe('First\n\nSecond');
  });
});

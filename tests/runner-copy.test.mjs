import test from 'node:test';
import assert from 'node:assert/strict';
import { createResultWriter } from '../src/runner-copy.js';

test('record and regular finishes rotate independently without repeating adjacent notes', () => {
  const write = createResultWriter(() => .75);
  const titles = new Set(), lines = new Set(), notes = new Set();
  let previous;
  for (let round = 0; round < 9; round++) {
    const record = round % 2 === 1;
    const result = write({ record, buns: 0, saved: true });
    assert.equal(/纪录|最佳/.test(result.title), record);
    assert.notEqual(result.note, previous);
    assert.doesNotMatch(result.text, /再跑一次|下载成绩单|按住滑行|跳过刀叉/);
    previous = result.note;
    titles.add(result.title);lines.add(result.text);notes.add(result.note);
  }
  assert.equal(titles.size, 9);
  assert.equal(lines.size, 9);
  assert.equal(notes.size, 3);
});

test('the interview uses this run’s bun count and storage failures stay explicit', () => {
  const interview = buns => createResultWriter(() => 0)({ record: false, buns, saved: false });
  assert.match(interview(7).text, /7 个小笼包/);
  assert.doesNotMatch(interview(0).text, /小笼包/);
  assert.match(interview(0).note, /无法保存/);
});

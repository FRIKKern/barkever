import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {checked, type AskNote} from './ai/ask.ts'

// Ask accepts a citation written after a sentence's closing . ! or ? (see ai.test.ts). Other scripts close
// sentences with their own marks: 。！？ in Japanese and Chinese, । in Hindi, ؟ in Arabic. Those count too.
const NOTES: AskNote[] = [
  {id: 'ja', title: '週次ミーティング', text: 'カルーセルを削除することに決めた。'},
  {id: 'zh', title: '设计评审', text: '第二轮去掉了轮播图。'},
  {id: 'hi', title: 'पढ़ाई', text: 'मैंने किताबें पढ़ीं और लौटा दीं।'},
  {id: 'ar', title: 'الاجتماع', text: 'قررنا حذف الشريط المتحرك.'},
]
const cite = (id: string, answer: string) => ({found: true, answer, citations: [{id, quote: NOTES.find((n) => n.id === id)!.text}]})

test('a citation after the closing mark of a Japanese, Chinese, Hindi or Arabic sentence cites that sentence', () => {
  for (const [id, answer] of [
    ['ja', 'カルーセルは削除されました。[1]'],
    ['ja', 'カルーセルは削除されましたか？ [1]'],
    ['ja', 'カルーセルは削除されました！[1]'],
    ['zh', '第二轮去掉了轮播图。[1]'],
    ['hi', 'किताबें लौटा दी गईं। [1]'],
    ['ar', 'هل تم حذف الشريط المتحرك؟[1]'],
  ])
    assert.deepEqual(checked(cite(id, answer), NOTES), cite(id, answer), answer)
})

test('a citation after a Japanese full stop does not cover the next sentence', () => {
  const answer = 'カルーセルは削除されました。[1] 第二ラウンドで削除されました。'
  assert.throws(() => checked(cite('ja', answer), NOTES), /A sentence.*has no citation/)
})

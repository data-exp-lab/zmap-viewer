import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const filter = join(dirname(fileURLToPath(import.meta.url)), 'queue-order.jq')

interface Issue {
  number: number
  labels?: string[]
  body?: string
}

function order(issues: Issue[]): { n: number; prio: string; from: string }[] {
  const input = JSON.stringify(
    issues.map((i) => ({
      number: i.number,
      title: `t${i.number}`,
      body: i.body ?? '',
      labels: (i.labels ?? []).map((name) => ({ name })),
    })),
  )
  const r = spawnSync('jq', ['-r', '-f', filter], { input, encoding: 'utf8' })
  expect(r.status, r.stderr).toBe(0)
  return r.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [n, prio, from] = l.split('\t')
      return { n: Number(n), prio, from }
    })
}
const nums = (issues: Issue[]) => order(issues).map((o) => o.n)
const HIGH = 'agents: priority high'
const LOW = 'agents: priority low'

describe('queue-order.jq', () => {
  it('orders by number without priority labels', () => {
    expect(nums([{ number: 5 }, { number: 2 }, { number: 9 }])).toEqual([2, 5, 9])
  })

  it('runs high, then medium, then low, ties by number', () => {
    const r = nums([
      { number: 1, labels: [LOW] },
      { number: 2 },
      { number: 3, labels: [HIGH] },
      { number: 4, labels: [LOW] },
      { number: 5, labels: [HIGH] },
      { number: 6 },
    ])
    expect(r).toEqual([3, 5, 2, 6, 1, 4])
  })

  it('treats both labels as high', () => {
    expect(nums([{ number: 1 }, { number: 2, labels: [LOW, HIGH] }])).toEqual([2, 1])
  })

  it('lets a dependency inherit high priority and reports the source', () => {
    const r = order([
      { number: 10 },
      { number: 20, labels: [LOW] },
      { number: 30, labels: [HIGH], body: 'Intro\n  Depends on #20' },
    ])
    expect(r.map((o) => o.n)).toEqual([20, 30, 10])
    expect(r[0]).toMatchObject({ prio: 'high', from: '30' })
    expect(r[1].from).toBe('')
  })

  it('carries priority along a chain', () => {
    const r = order([
      { number: 1, labels: [LOW] },
      { number: 2 },
      { number: 3, labels: [LOW], body: 'depends on #1' },
      { number: 4, labels: [HIGH], body: 'Depends on #3' },
      { number: 5, labels: [LOW], body: 'DEPENDS ON #4, #3' },
    ])
    expect(r.map((o) => o.n)).toEqual([1, 3, 4, 2, 5])
    expect(r.find((o) => o.n === 1)).toMatchObject({ prio: 'high', from: '4' })
  })

  it('ignores dependencies on issues that are not ready', () => {
    expect(
      nums([{ number: 1 }, { number: 2 }, { number: 3, labels: [HIGH], body: 'Depends on #1000' }]),
    ).toEqual([3, 1, 2])
  })

  it('does not match depends-on text mid-line', () => {
    expect(
      nums([
        { number: 1, labels: [LOW] },
        { number: 2, labels: [HIGH], body: 'see: depends on #1' },
      ]),
    ).toEqual([2, 1])
  })

  it('terminates on cycles with a stable order', () => {
    const issues: Issue[] = [
      { number: 1, body: 'Depends on #2' },
      { number: 2, labels: [HIGH], body: 'Depends on #3' },
      { number: 3, labels: [LOW], body: 'Depends on #1\nDepends on #3' },
    ]
    expect(nums(issues)).toEqual([1, 2, 3])
    expect(nums([...issues].reverse())).toEqual([1, 2, 3])
  })
})

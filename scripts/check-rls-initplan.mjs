#!/usr/bin/env node
// Static RLS "initplan" check.
//
// Replays supabase/migrations in filename order (create / drop policy, drop table), so later migrations that
// drop or recreate a policy win, then reports the FINAL policies whose USING / WITH CHECK expressions call
// auth.uid() / auth.jwt() / auth.role() / current_setting() without a `(select ...)` wrapper.
//
// An unwrapped call is re-evaluated for every row; `(select auth.uid())` becomes a Postgres InitPlan that is
// evaluated once per statement.
//
// Usage: node scripts/check-rls-initplan.mjs [migrationsDir] [--list] [--fail]
//   --list  print every unwrapped policy
//   --fail  exit 1 when any unwrapped policy remains (for CI)

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CALL = /\b(?:auth\s*\.\s*(?:uid|jwt|role)|current_setting)\s*\(/gi

/** Remove `--` and block comments and blank out string literals, keeping offsets stable. */
function stripComments(sql) {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const n = sql[i + 1]
    if (c === '-' && n === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
    } else if (c === '/' && n === '*') {
      i += 2
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i += 2
      out += ' '
    } else if (c === "'") {
      out += c
      i++
      while (i < sql.length) {
        out += sql[i]
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += "'"
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
    } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      // dollar-quoted body (function bodies, DO blocks): copy verbatim
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)[0]
      const end = sql.indexOf(tag, i + tag.length)
      const stop = end === -1 ? sql.length : end + tag.length
      out += sql.slice(i, stop)
      i = stop
    } else {
      out += c
      i++
    }
  }
  return out
}

/** Split into statements on top-level semicolons (ignores ; inside quotes / dollar quotes / parens). */
function splitStatements(sql) {
  const stmts = []
  let cur = ''
  let depth = 0
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    if (c === "'") {
      let j = i + 1
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2
        else if (sql[j] === "'") break
        else j++
      }
      cur += sql.slice(i, j + 1)
      i = j + 1
    } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)[0]
      const end = sql.indexOf(tag, i + tag.length)
      const stop = end === -1 ? sql.length : end + tag.length
      cur += sql.slice(i, stop)
      i = stop
    } else {
      if (c === '(') depth++
      if (c === ')') depth--
      if (c === ';' && depth <= 0) {
        if (cur.trim()) stmts.push(cur.trim())
        cur = ''
      } else cur += c
      i++
    }
  }
  if (cur.trim()) stmts.push(cur.trim())
  return stmts
}

const IDENT = '(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)'
const QNAME = `${IDENT}(?:\\s*\\.\\s*${IDENT})?`
const unq = (s) => s.replace(/"/g, '').replace(/^public\s*\./i, '').trim().toLowerCase()

/** Index of the paren matching the one at `open`. */
function matchParen(s, open) {
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === "'") {
      i++
      while (i < s.length && !(s[i] === "'" && s[i + 1] !== "'")) i += s[i] === "'" ? 2 : 1
    } else if (s[i] === '(') depth++
    else if (s[i] === ')' && --depth === 0) return i
  }
  return -1
}

/** Parse one `create policy` statement into its parts. */
export function parseCreatePolicy(stmt) {
  const m = stmt.match(new RegExp(`^create\\s+policy\\s+(${IDENT})\\s+on\\s+(${QNAME})([\\s\\S]*)$`, 'i'))
  if (!m) return null
  const rest = m[3]
  const clauses = { using: null, check: null }
  for (const [key, re] of [
    ['using', /\busing\s*\(/i],
    ['check', /\bwith\s+check\s*\(/i],
  ]) {
    const hit = re.exec(rest)
    if (hit) {
      const open = hit.index + hit[0].length - 1
      clauses[key] = rest.slice(open + 1, matchParen(rest, open))
    }
  }
  const head = rest.split(/\b(?:using|with\s+check)\s*\(/i)[0]
  const cmd = (head.match(/\bfor\s+(all|select|insert|update|delete)\b/i) || [, 'all'])[1].toLowerCase()
  const toMatch = head.match(/\bto\s+([\s\S]+)$/i)
  const roles = toMatch ? toMatch[1].trim().replace(/\s+/g, ' ') : null
  const permissive = !/\bas\s+restrictive\b/i.test(head)
  return { name: unq(m[1]), table: unq(m[2]), cmd, roles, permissive, using: clauses.using, check: clauses.check }
}

/** Compute the final policy set by replaying every migration in order. */
export function finalPolicies(dir) {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  const policies = new Map() // `${table}.${name}` -> policy
  for (const file of files) {
    const sql = stripComments(readFileSync(join(dir, file), 'utf8'))
    for (const stmt of splitStatements(sql)) {
      let m
      if ((m = stmt.match(new RegExp(`^drop\\s+policy\\s+(?:if\\s+exists\\s+)?(${IDENT})\\s+on\\s+(${QNAME})`, 'i')))) {
        policies.delete(`${unq(m[2])}.${unq(m[1])}`)
      } else if ((m = stmt.match(new RegExp(`^drop\\s+table\\s+(?:if\\s+exists\\s+)?(${QNAME}(?:\\s*,\\s*${QNAME})*)`, 'i')))) {
        for (const t of m[1].split(',').map(unq)) for (const key of [...policies.keys()]) if (key.startsWith(`${t}.`)) policies.delete(key)
      } else if (/^create\s+policy\b/i.test(stmt)) {
        const p = parseCreatePolicy(stmt)
        if (p) policies.set(`${p.table}.${p.name}`, { ...p, file })
      }
    }
  }
  return [...policies.values()]
}

/** True when `expr` calls auth.uid()/jwt()/role()/current_setting() outside any `(select ...)` group. */
export function hasUnwrappedAuthCall(expr) {
  if (!expr) return false
  const text = stripComments(expr)
  CALL.lastIndex = 0
  let hit
  while ((hit = CALL.exec(text))) {
    // Walk outwards through the enclosing paren groups; wrapped when any of them opens with `select`.
    let depth = 0
    let wrapped = false
    for (let i = hit.index - 1; i >= 0; i--) {
      if (text[i] === ')') depth++
      else if (text[i] === '(') {
        if (depth > 0) depth--
        else if (/^\(\s*select\b/i.test(text.slice(i, i + 40))) {
          wrapped = true
          break
        }
      }
    }
    if (!wrapped) return true
  }
  return false
}

export function summarize(dir) {
  const policies = finalPolicies(dir)
  const unwrapped = policies.filter((p) => hasUnwrappedAuthCall(p.using) || hasUnwrappedAuthCall(p.check))
  return { total: policies.length, unwrapped, policies }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dir = resolve(args.find((a) => !a.startsWith('--')) ?? 'supabase/migrations')
  const { total, unwrapped } = summarize(dir)
  console.log(`final RLS policies: ${total}`)
  console.log(`unwrapped auth.uid()/jwt()/role()/current_setting(): ${unwrapped.length} of ${total}`)
  if (args.includes('--list')) for (const p of unwrapped) console.log(`  ${p.table}.${p.name} (${p.file})`)
  if (args.includes('--fail') && unwrapped.length) process.exit(1)
}

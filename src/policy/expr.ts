// Tiny evaluator for the `when:` / `requires:` strings in policy.yaml.
// Grammar: or := and ("or" and)* ; and := not ("and" not)* ; not := "not" not | cmp ;
//          cmp := sum (("<"|"<="|">"|">="|"=="|"!=") sum)? ; sum := prod (("+"|"-") prod)* ;
//          prod := atom ("*" atom)* ; atom := number | name(.name)* | "(" or ")"
// Names resolve against a variables object; dotted names walk into nested objects. A bare name
// that is not a variable must be one of the declared constants (e.g. provider ids such as
// `google`), otherwise evaluation throws. This keeps typos in policy.yaml from passing silently.

export type Value = number | boolean | string;
export type Vars = Record<string, unknown>;

type Tok = { t: "num"; v: number } | { t: "name"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "==", "!="].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("<>()*+-".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: "num", v: Number(num[0]) }); i += num[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i));
    if (name) { out.push({ t: "name", v: name[0] }); i += name[0].length; continue; }
    throw new Error(`policy expression: unexpected '${c}' in "${src}"`);
  }
  return out;
}

export function evaluate(src: string, vars: Vars, constants: ReadonlySet<string> = new Set()): Value {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isWord = (w: string) => peek()?.t === "name" && peek()!.v === w;
  const isOp = (o: string) => peek()?.t === "op" && peek()!.v === o;

  const resolve = (name: string): Value => {
    let cur: unknown = vars;
    for (const part of name.split(".")) {
      if (cur !== null && typeof cur === "object" && part in (cur as object)) cur = (cur as Record<string, unknown>)[part];
      else { cur = undefined; break; }
    }
    if (cur === undefined) {
      if (!name.includes(".") && constants.has(name)) return name;
      throw new Error(`policy expression: unknown name '${name}' in "${src}"`);
    }
    if (typeof cur === "number" || typeof cur === "boolean" || typeof cur === "string") return cur;
    throw new Error(`policy expression: '${name}' is not a scalar in "${src}"`);
  };

  const num = (v: Value, what: string): number => {
    if (typeof v !== "number") throw new Error(`policy expression: ${what} needs a number in "${src}"`);
    return v;
  };

  function atom(): Value {
    const tk = peek();
    if (!tk) throw new Error(`policy expression: unexpected end of "${src}"`);
    if (tk.t === "num") { p++; return tk.v; }
    if (tk.t === "op" && tk.v === "(") { p++; const v = or(); if (!isOp(")")) throw new Error(`policy expression: missing ')' in "${src}"`); p++; return v; }
    if (tk.t === "name" && !["and", "or", "not"].includes(tk.v)) { p++; return resolve(tk.v); }
    throw new Error(`policy expression: unexpected '${tk.v}' in "${src}"`);
  }
  function prod(): Value {
    let v = atom();
    while (isOp("*")) { p++; v = num(v, "*") * num(atom(), "*"); }
    return v;
  }
  function sum(): Value {
    let v = prod();
    while (isOp("+") || isOp("-")) {
      const op = toks[p++]!.v;
      const r = prod();
      v = op === "+" ? num(v, "+") + num(r, "+") : num(v, "-") - num(r, "-");
    }
    return v;
  }
  function cmp(): Value {
    const l = sum();
    const tk = peek();
    if (tk?.t === "op" && ["<", "<=", ">", ">=", "==", "!="].includes(tk.v)) {
      p++;
      const r = sum();
      switch (tk.v) {
        case "==": return l === r;
        case "!=": return l !== r;
        case "<": return num(l, "<") < num(r, "<");
        case "<=": return num(l, "<=") <= num(r, "<=");
        case ">": return num(l, ">") > num(r, ">");
        default: return num(l, ">=") >= num(r, ">=");
      }
    }
    return l;
  }
  function not(): Value {
    if (isWord("not")) { p++; return !truthy(not()); }
    return cmp();
  }
  function and(): Value {
    let v = not();
    while (isWord("and")) { p++; const r = not(); v = truthy(v) && truthy(r); }
    return v;
  }
  function or(): Value {
    let v = and();
    while (isWord("or")) { p++; const r = and(); v = truthy(v) || truthy(r); }
    return v;
  }

  const v = or();
  if (p !== toks.length) throw new Error(`policy expression: trailing input in "${src}"`);
  return v;
}

function truthy(v: Value): boolean {
  return typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : v.length > 0;
}

export function test(src: string, vars: Vars, constants?: ReadonlySet<string>): boolean {
  return truthy(evaluate(src, vars, constants));
}

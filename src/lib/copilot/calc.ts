/** Safe arithmetic evaluator (no eval): + - * / ^ %, parentheses, decimals, commas in numbers. */
export function calculate(expression: string): { expression: string; result: number } | { error: string } {
  const src = expression.replace(/,/g, "").replace(/₹/g, "").trim();
  let i = 0;
  const peek = () => src[i];
  const skip = () => {
    while (src[i] === " ") i++;
  };
  function num(): number {
    skip();
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i));
    if (!m) throw new Error(`Expected a number at position ${i}`);
    i += m[0].length;
    skip();
    if (peek() === "%") {
      i++;
      return Number(m[0]) / 100;
    }
    return Number(m[0]);
  }
  function factor(): number {
    skip();
    if (peek() === "(") {
      i++;
      const v = expr();
      skip();
      if (peek() !== ")") throw new Error("Missing )");
      i++;
      skip();
      return v;
    }
    if (peek() === "-") {
      i++;
      return -factor();
    }
    return num();
  }
  function power(): number {
    const b = factor();
    skip();
    if (peek() === "^") {
      i++;
      return Math.pow(b, power());
    }
    return b;
  }
  function term(): number {
    let v = power();
    for (;;) {
      skip();
      const c = peek();
      if (c === "*" || c === "/") {
        i++;
        const r = power();
        if (c === "/" && r === 0) throw new Error("Division by zero");
        v = c === "*" ? v * r : v / r;
      } else return v;
    }
  }
  function expr(): number {
    let v = term();
    for (;;) {
      skip();
      const c = peek();
      if (c === "+" || c === "-") {
        i++;
        const r = term();
        v = c === "+" ? v + r : v - r;
      } else return v;
    }
  }
  try {
    const v = expr();
    skip();
    if (i < src.length) throw new Error(`Unexpected '${src[i]}' at position ${i}`);
    return { expression, result: Math.round(v * 1e6) / 1e6 };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

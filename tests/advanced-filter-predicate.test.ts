import { describe, expect, it } from "vitest";
import {
  emptyTree,
  isConditionComplete,
  makeCondition,
  type FilterCondition,
  type FilterGroup,
  type FilterNode,
  type FilterTree,
  type FilterValue,
} from "@/lib/dashboard-utils";
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";

/* QA BUG-002 — "סינונים מתקדמים": an incomplete condition must never change
 * the results (it used to empty the table), select values must match, and
 * several conditions must combine. */

type Row = { name: string; type: string; status: string; amount: string };
type Col = keyof Row;

const ROWS: Row[] = [
  { name: "דנה", type: "ליד", status: "ליד חדש", amount: "100" },
  { name: "יוסי", type: "לקוח", status: "בטיפול", amount: "250" },
  { name: "רון", type: "לקוח", status: "ליד חדש", amount: "50" },
  { name: "מיכל", type: "שיתוף פעולה", status: "סגור", amount: "" },
];

const cellOf = (r: Row, c: Col) => r[c];

function cond(
  column: Col,
  type: FilterCondition<Col>["type"],
  op: FilterCondition<Col>["op"],
  value: FilterValue,
): FilterCondition<Col> {
  return { ...makeCondition<Col>(column, type), op, value };
}

function tree(
  children: FilterNode<Col>[],
  logic: "AND" | "OR" = "AND",
): FilterTree<Col> {
  return { ...emptyTree<Col>(), logic, children };
}

function group(
  children: FilterNode<Col>[],
  logic: "AND" | "OR" = "AND",
): FilterGroup<Col> {
  return { kind: "group", id: `g-${Math.random()}`, logic, children };
}

const names = (t: FilterTree<Col>) =>
  ROWS.filter((r) => evaluateFilterTree(t, r, cellOf)).map((r) => r.name);

const ALL = ROWS.map((r) => r.name);

describe("isConditionComplete", () => {
  it("a freshly added dropdown condition (no value yet) is incomplete", () => {
    expect(isConditionComplete(makeCondition<Col>("type", "dropdown"))).toBe(
      false,
    );
  });

  it("blank / whitespace single values are incomplete", () => {
    expect(
      isConditionComplete(cond("status", "dropdown", "הוא", { kind: "single", v: "  " })),
    ).toBe(false);
    expect(
      isConditionComplete(cond("status", "dropdown", "הוא", { kind: "single", v: "סגור" })),
    ).toBe(true);
  });

  it("value-less operators are complete", () => {
    expect(
      isConditionComplete(cond("status", "dropdown", "ריק", { kind: "none" })),
    ).toBe(true);
  });

  it("ranges need both ends, multi lists need an item", () => {
    expect(
      isConditionComplete(
        cond("amount", "number", "בין", { kind: "range", from: "1", to: "" }),
      ),
    ).toBe(false);
    expect(
      isConditionComplete(
        cond("amount", "number", "בין", { kind: "range", from: "1", to: "9" }),
      ),
    ).toBe(true);
    expect(
      isConditionComplete(
        cond("type", "dropdown", "אחד מהערכים", { kind: "many", v: [] }),
      ),
    ).toBe(false);
  });

  it("an operator foreign to the column type is incomplete", () => {
    // What the panel used to store when switching a text column to a
    // dropdown column: "מכיל" on a dropdown.
    expect(
      isConditionComplete(
        cond("type", "dropdown", "מכיל", { kind: "single", v: "" }),
      ),
    ).toBe(false);
  });

  it("a value whose kind doesn't fit the operator is incomplete", () => {
    expect(
      isConditionComplete(cond("type", "dropdown", "הוא", { kind: "none" })),
    ).toBe(false);
  });
});

describe("evaluateFilterTree — incomplete conditions are no-ops", () => {
  it("selecting a column alone does not change the results", () => {
    expect(names(tree([makeCondition<Col>("type", "dropdown")]))).toEqual(ALL);
    expect(names(tree([makeCondition<Col>("status", "dropdown")]))).toEqual(
      ALL,
    );
  });

  it("heals saved views holding the old stale operator", () => {
    const saved = tree([
      cond("type", "dropdown", "מכיל", { kind: "single", v: "" }),
    ]);
    expect(names(saved)).toEqual(ALL);
  });

  it("heals ops that used to filter on an empty value", () => {
    expect(
      names(tree([cond("name", "text", "לא שווה ל", { kind: "single", v: "" })])),
    ).toEqual(ALL);
    expect(
      names(
        tree([cond("amount", "number", "בין", { kind: "range", from: "", to: "" })]),
      ),
    ).toEqual(ALL);
  });

  it("an incomplete sibling under OR doesn't make every row pass", () => {
    const t = tree(
      [
        cond("status", "dropdown", "הוא", { kind: "single", v: "סגור" }),
        makeCondition<Col>("type", "dropdown"),
      ],
      "OR",
    );
    expect(names(t)).toEqual(["מיכל"]);
  });

  it("a group holding only incomplete conditions is ignored", () => {
    const t = tree(
      [
        cond("type", "dropdown", "הוא", { kind: "single", v: "לקוח" }),
        group([makeCondition<Col>("status", "dropdown")]),
      ],
      "OR",
    );
    expect(names(t)).toEqual(["יוסי", "רון"]);
  });
});

describe("evaluateFilterTree — select values and combinations", () => {
  it("filters by contact type once a value is chosen", () => {
    expect(
      names(tree([cond("type", "dropdown", "הוא", { kind: "single", v: "לקוח" })])),
    ).toEqual(["יוסי", "רון"]);
    expect(
      names(
        tree([cond("type", "dropdown", "אינו", { kind: "single", v: "לקוח" })]),
      ),
    ).toEqual(["דנה", "מיכל"]);
  });

  it("filters by status (team-configured names)", () => {
    expect(
      names(
        tree([cond("status", "dropdown", "הוא", { kind: "single", v: "ליד חדש" })]),
      ),
    ).toEqual(["דנה", "רון"]);
    expect(
      names(
        tree([
          cond("status", "dropdown", "אחד מהערכים", {
            kind: "many",
            v: ["בטיפול", "סגור"],
          }),
        ]),
      ),
    ).toEqual(["יוסי", "מיכל"]);
  });

  it("multiple conditions combine with AND", () => {
    const t = tree([
      cond("type", "dropdown", "הוא", { kind: "single", v: "לקוח" }),
      cond("status", "dropdown", "הוא", { kind: "single", v: "ליד חדש" }),
    ]);
    expect(names(t)).toEqual(["רון"]);
  });

  it("multiple conditions combine with OR", () => {
    const t = tree(
      [
        cond("type", "dropdown", "הוא", { kind: "single", v: "ליד" }),
        cond("status", "dropdown", "הוא", { kind: "single", v: "סגור" }),
      ],
      "OR",
    );
    expect(names(t)).toEqual(["דנה", "מיכל"]);
  });

  it("an incomplete third condition leaves the AND of the others intact", () => {
    const t = tree([
      cond("type", "dropdown", "הוא", { kind: "single", v: "לקוח" }),
      cond("amount", "number", "גדול מ", { kind: "single", v: "100" }),
      makeCondition<Col>("status", "dropdown"),
    ]);
    expect(names(t)).toEqual(["יוסי"]);
  });

  it("nested groups still evaluate", () => {
    const t = tree([
      cond("type", "dropdown", "הוא", { kind: "single", v: "לקוח" }),
      group(
        [
          cond("status", "dropdown", "הוא", { kind: "single", v: "בטיפול" }),
          cond("amount", "number", "קטן מ", { kind: "single", v: "60" }),
        ],
        "OR",
      ),
    ]);
    expect(names(t)).toEqual(["יוסי", "רון"]);
  });

  it("value-less operators still apply", () => {
    expect(
      names(tree([cond("amount", "number", "ריק", { kind: "none" })])),
    ).toEqual(["מיכל"]);
  });
});

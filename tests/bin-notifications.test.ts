import { describe, expect, it } from "vitest";
import {
  CALENDAR_REMOVED_MESSAGE,
  deletedMessage,
  restoredMessage,
} from "@/lib/recycle-bin/types";

// BUG-016 — every delete / restore names the entity and confirms success,
// with Hebrew verbs agreeing in gender and number.
describe("delete / restore notifications", () => {
  it("names the entity on a single delete and restore", () => {
    expect(deletedMessage("contact")).toBe("איש הקשר נמחק בהצלחה");
    expect(restoredMessage("contact")).toBe("איש הקשר שוחזר בהצלחה");
    expect(deletedMessage("pipeline_item")).toBe("הפרויקט נמחק בהצלחה");
    expect(restoredMessage("document")).toBe("המסמך שוחזר בהצלחה");
  });

  it("uses the feminine verb for feminine nouns", () => {
    expect(deletedMessage("task")).toBe("המשימה נמחקה בהצלחה");
    expect(restoredMessage("calendar_event")).toBe("הפגישה שוחזרה בהצלחה");
  });

  it("counts plurals", () => {
    expect(deletedMessage("contact", 3)).toBe("3 אנשי קשר נמחקו בהצלחה");
    expect(restoredMessage("task", 2)).toBe("2 משימות שוחזרו בהצלחה");
  });

  it("removing a Google calendar says it was removed from Label, not deleted", () => {
    expect(CALENDAR_REMOVED_MESSAGE).toBe("היומן הוסר מ-Label בהצלחה");
    expect(deletedMessage("calendar")).toBe("היומן נמחק בהצלחה");
  });
});

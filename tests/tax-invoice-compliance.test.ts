import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  taxInvoiceCompliant,
  businessTaxId,
  itaAllocationNumber,
} from "@/lib/billing/tax-invoice";

describe("taxInvoiceCompliant", () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env };
  });

  afterEach(() => {
    process.env = env;
  });

  it("requires both tax id and ITA allocation", () => {
    process.env.BILLING_BUSINESS_TAX_ID = "123456789";
    process.env.BILLING_ITA_ALLOCATION_NUMBER = "987654321";
    expect(taxInvoiceCompliant()).toBe(true);
    expect(businessTaxId()).toBe("123456789");
    expect(itaAllocationNumber()).toBe("987654321");
  });

  it("is false when tax id is set but allocation is missing", () => {
    process.env.BILLING_BUSINESS_TAX_ID = "123456789";
    delete process.env.BILLING_ITA_ALLOCATION_NUMBER;
    expect(taxInvoiceCompliant()).toBe(false);
  });

  it("is false when allocation is set but tax id is missing", () => {
    delete process.env.BILLING_BUSINESS_TAX_ID;
    process.env.BILLING_ITA_ALLOCATION_NUMBER = "987654321";
    expect(taxInvoiceCompliant()).toBe(false);
  });
});

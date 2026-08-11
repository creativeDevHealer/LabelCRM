import { describe, expect, it } from "vitest";
import { buildLeadUtm } from "@/lib/facebook/lead-processor";
import type { FacebookLead } from "@/lib/facebook/client";

/**
 * Client feedback (2026-08-11): "We don't have the UTM".
 *
 * Facebook leads were reaching Contacts with an empty `utm` block even though
 * the Graph response carried the campaign, ad set and creative. The contact's
 * UTM columns are the only place a salesperson can see which ad produced a
 * lead, so the mapping is worth pinning down.
 *
 * The fixture is the exact payload the client sent, taken from the stored
 * `facebook_leads.raw_payload` for lead 1545775463542449.
 */
const CLIENT_LEAD: FacebookLead = {
  id: "1545775463542449",
  created_time: "2026-08-10T08:05:28+0000",
  ad_id: "120221413560960680",
  ad_name: "Creative 1 - copy 1",
  adset_id: "120221413561050680",
  adset_name: "List&Engage2",
  campaign_id: "120221413560870680",
  campaign_name: "Test - Evo | Leads | Audiences 6.5.25 | No Touch",
  form_id: "1365662411318946",
  is_organic: false,
  field_data: [
    { name: "full name", values: ["Shira Halbershtain"] },
    { name: "email", values: ["shiraa101@gmail.com"] },
    { name: "phone_number", values: ["+972549172233"] },
  ],
};

const FORM_NAME = "Evo - טופס לידים - קריאייטיב עשיר - 4.5.25 - ת״א";

describe("buildLeadUtm", () => {
  it("maps the client's payload onto the contact's UTM block", () => {
    expect(buildLeadUtm(CLIENT_LEAD, FORM_NAME)).toEqual({
      platform: "Facebook",
      source: "Test - Evo | Leads | Audiences 6.5.25 | No Touch",
      medium: "paid",
      adset: "List&Engage2",
      ad: "Creative 1 - copy 1",
      creative: "",
      formName: FORM_NAME,
      leadId: "1545775463542449",
      landingUrl: "",
    });
  });

  it("prefers human-readable names over ids", () => {
    // The whole point: "120221413560870680" in a contacts column tells a
    // salesperson nothing, so ids stay on the pipeline item / raw_payload.
    const utm = buildLeadUtm(CLIENT_LEAD, FORM_NAME);
    const joined = Object.values(utm).join(" ");
    expect(joined).not.toContain(CLIENT_LEAD.campaign_id!);
    expect(joined).not.toContain(CLIENT_LEAD.adset_id!);
    expect(joined).not.toContain(CLIENT_LEAD.ad_id!);
  });

  it("marks an organic lead as such rather than leaving the medium blank", () => {
    const utm = buildLeadUtm(
      { ...CLIENT_LEAD, is_organic: true, campaign_id: undefined, campaign_name: undefined },
      FORM_NAME,
    );
    expect(utm.medium).toBe("organic");
    expect(utm.source).toBe("");
  });

  it("leaves the medium empty when Graph reports neither campaign nor organic", () => {
    // Distinguishes "we know it was organic" from "Graph withheld the fields",
    // so an unattributed lead is not mislabelled as organic.
    const utm = buildLeadUtm(
      {
        id: "1",
        created_time: "2026-08-10T08:05:28+0000",
        field_data: [],
      },
      null,
    );
    expect(utm.medium).toBe("");
    expect(utm.platform).toBe("Facebook");
    expect(utm.leadId).toBe("1");
  });

  it("fills every key so the block never has undefined holes", () => {
    // `contacts.utm` is a jsonb column read directly by the UI; an undefined
    // value would serialise away and leave the column missing rather than "".
    const utm = buildLeadUtm(
      { id: "2", created_time: "", field_data: [] },
      null,
    );
    for (const [key, value] of Object.entries(utm)) {
      expect(typeof value, `${key} should be a string`).toBe("string");
    }
  });
});

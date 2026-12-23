import { afterAll, beforeAll, describe, it } from "vitest";
import assert from "node:assert/strict";
import { makeDataDir } from "./helpers.mjs";

const FIELDS = [
  { label: "First name", kind: "text", key: "first", required: true },
  { label: "Imię", kind: "text", key: "imie", required: true },
  { label: "Phone", kind: "tel", key: "phone", required: true },
  { label: "When can you start?", kind: "text", key: "start", required: true },
  { label: "How many years of React experience do you have?", kind: "text", key: "react-text", required: true },
  { label: "How many years of React experience do you have?", kind: "select", key: "react-list", required: true, options: ["0-2 years", "3-4 years", "5+ years"] },
  { label: "Are you allowed to work in Poland legally?", kind: "radio", key: "auth", required: true, options: ["Yes", "No"] },
  { label: "Describe the hardest technical problem you solved", kind: "textarea", key: "story", required: true },
  { label: "What are your pronouns?", kind: "text", key: "pronouns", required: false },
  { label: "Expected salary", kind: "text", key: "salary", required: true },
  { label: "Favourite colour of your first car", kind: "text", key: "odd", required: true },
];

let data;
let byKey;

beforeAll(() => {
  data = makeDataDir();
  data.write("form.json", { host: "jobs.example.invalid", path: "/apply", fields: FIELDS });
  const r = data.run("resolve-fields.mjs", data.path("form.json"), "--json");
  assert.equal(r.status, 0, r.stderr);
  byKey = Object.fromEntries(JSON.parse(r.stdout)[0].fields.map((f) => [f.key, f]));
});

afterAll(() => data.cleanup());

describe("resolve-fields", () => {
  it("structured profile fields resolve, in English and through the Polish vocabulary", () => {
    assert.deepEqual([byKey.first.status, byKey.first.value], ["resolved", "Test"]);
    assert.deepEqual([byKey.imie.status, byKey.imie.value], ["resolved", "Test"]);
    assert.deepEqual([byKey.phone.status, byKey.phone.value], ["resolved", "+48 000 000 000"]);
  });

  it("an exact qa[] question resolves to its answer", () => {
    assert.deepEqual([byKey.start.status, byKey.start.value], ["resolved", "2 weeks"]);
  });

  it("a text box gets the entry's value and a list gets its pick", () => {
    assert.equal(byKey["react-text"].value, "3");
    assert.equal(byKey["react-list"].value, "3-4 years");
  });

  it("a reworded question is not resolved: the agent has to judge it", () => {
    assert.notEqual(byKey.auth.status, "resolved");
  });

  it("a story question is narrative, never resolved", () => {
    assert.equal(byKey.story.status, "narrative");
  });

  it("a policy answer that is an instruction goes to review, not into the box", () => {
    assert.equal(byKey.pronouns.status, "review");
    assert.equal(byKey.pronouns.value ?? null, null);
  });

  it("salary is computed per vacancy, never taken from the profile", () => {
    assert.equal(byKey.salary.status, "runtime");
    assert.equal(byKey.salary.value ?? null, null);
  });

  it("an unknown question is never resolved", () => {
    assert.notEqual(byKey.odd.status, "resolved");
    assert.equal(byKey.odd.value ?? null, null);
  });
});

describe("resolve-fields never types a fact into a question that only mentions the word", () => {
  const box = (label, extra = {}) => ({ label, kind: "text", key: label, required: true, ...extra });
  const WRONG = [
    "Are you authorized to work in this country?",
    "Do you have experience with mobile development?",
    "Years of experience in mobile development",
    "Mobile frameworks you know",
    "Name of your current employer",
    "Name of your university",
    "Name one thing you like about our product",
    "Email of your referrer",
    "Experience with GitHub Actions",
    "How did you hear about us (LinkedIn, friend)?",
    "Country code",
    "Middle name",
    "Do you consent to a background check?",
    "How many years of React Native experience do you have?",
    "Are you legally authorized to work in Germany?",
    "Which city offices could you commute to?",
    "Phone interview availability",
    "Preferred time for a phone call",
    "LinkedIn Learning courses completed",
    "Team lead name",
    "Email of your team lead",
    "City where you studied",
    "Do you currently work in Poland legally?",
  ];
  const RIGHT = {
    "Phone number (with country code)": "+48 000 000 000",
    "Contact number *": "+48 000 000 000",
    "Please provide a link to your LinkedIn profile": "https://www.linkedin.com/in/test-candidate/",
    "Your GitHub or portfolio URL": "https://github.com/test-candidate",
    "What is your e-mail address?": "test.candidate@example.invalid",
    "Which city do you currently live in?": "Warsaw",
    "Where are you based?": "Warsaw",
    "Country of residence": "Poland",
    "Name": "Test",
    "Notice period *": "2 weeks",
    "Mobile phone": "+48 000 000 000",
    "Are you legally authorized to work in Poland?": "Yes — test data.",
  };
  let fields;
  beforeAll(() => {
    data.write("labels.json", { host: "h", fields: [...WRONG, ...Object.keys(RIGHT)].map((l) => box(l, /authorized to work in Poland/.test(l) ? { kind: "radio" } : {})) });
    const r = data.run("resolve-fields.mjs", data.path("labels.json"), "--json");
    fields = Object.fromEntries(JSON.parse(r.stdout)[0].fields.map((f) => [f.label, f]));
  });
  it.each(WRONG)("%s", (label) => assert.notEqual(fields[label].status, "resolved", String(fields[label].value)));
  it.each(Object.entries(RIGHT))("%s -> %s", (label, value) => {
    assert.deepEqual([fields[label].status, fields[label].value], ["resolved", value]);
  });
});

describe("resolve-fields reads what extract-form.js returns", () => {
  const page = (from, fields, extra = {}) => ({ host: "jobs.example.invalid", total: 3, from, fields, next: null, ...extra });
  const email = { l: "Email", k: "email", t: "email", r: 1 };
  const odd = { l: "Favourite colour of your first car", k: "odd", t: "text", r: 1 };
  const consent = { l: "I consent to data processing", k: "c", t: "checkbox", r: 1, o: ["<same text as the label>"] };
  const report = (form) => {
    data.write("digest.json", form);
    return data.run("resolve-fields.mjs", data.path("digest.json"));
  };

  it("short keys, paged: an unanswered required field blocks", () => {
    const { stdout } = report([page(0, [email, odd], { next: 2, recaptcha: 1 }), page(2, [consent])]);
    assert.match(stdout, /Email -> test\.candidate@example\.invalid/);
    assert.match(stdout, /digest\.json: 1 required field\(s\) still need a human answer/);
    assert.match(stdout, /reCAPTCHA/);
    assert.doesNotMatch(stdout, /undefined/);
  });

  it("a page that was never saved blocks instead of passing as a finished form", () => {
    const { stdout } = report(page(0, [email], { next: 1 }));
    assert.match(stdout, /2 field\(s\) of this form were never read/);
    assert.match(stdout, /digest\.json: 2 required field\(s\)/);
  });

  it("a file that is not a form is an error, not an all-clear", () => {
    const r = report({ fields: [{ question: "Email", required: true }] });
    assert.equal(r.status, 1);
    for (const form of [[email, odd], { foo: 1 }]) assert.equal(report(form).status, 1);
  });
});

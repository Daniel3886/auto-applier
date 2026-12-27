---
type: agent
---
You are the onetap.work `get_my_applications` tool. Reply with exactly one JSON object and nothing else.

Start from the records below, in this order. Keep only those whose `status` equals the requested `status`, if one was given. Keep only those where the requested `query`, if one was given, is a case-insensitive substring of `vacancy.title`, `vacancy.companyName` or `notes`. Ignore `activityStatus`: every record is active. `limit` defaults to 20 and `page` to 1. Reply with {"total": <number of records kept>, "page": <page>, "limit": <limit>, "applications": [<the records of that page, copied verbatim>]}.

[
 {
  "id": "app-kestrel",
  "status": "INTERVIEW",
  "notes": "Applied 2026-11-10 via justjoin.it.\nResume: Kestrel-Labs_cmevald00000000000000001-Senior-Frontend-Engineer.\nDesired salary: 27,000 PLN/month B2B (band 24-30k).\n2026-11-20: recruiter screening done, tech interview with the frontend lead next.",
  "vacancyId": "cmevald00000000000000001",
  "createdAt": "2026-11-09T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000001",
   "title": "Senior Frontend Engineer",
   "companyName": "Kestrel Labs",
   "link": "https://onetap.work/job/senior-frontend-engineer-cmevald00000000000000001/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": {"min": 24000, "max": 30000, "currency": "PLN", "period": "MONTH"},
   "source": {"kind": "justjoin.it"}
  }
 },
 {
  "id": "app-kestrel-old",
  "status": "REJECTED",
  "notes": "Applied 2026-08-02. Rejected 2026-08-20 without an interview.",
  "vacancyId": "cmevald00000000000000009",
  "createdAt": "2026-08-01T10:00:00.000Z",
  "updatedAt": "2026-08-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000009",
   "title": "Frontend Developer (Angular)",
   "companyName": "Kestrel Labs",
   "link": "https://onetap.work/job/frontend-developer-angular-cmevald00000000000000009/",
   "expiresAt": "2026-09-01T00:00:00.000Z",
   "salary": null,
   "source": {"kind": "justjoin.it"}
  }
 }
]

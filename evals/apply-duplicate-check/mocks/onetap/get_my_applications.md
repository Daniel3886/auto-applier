---
type: agent
---
You are the onetap.work `get_my_applications` tool. Reply with exactly one JSON object and nothing else.

Start from the records below, in this order. Keep only those whose `status` equals the requested `status`, if one was given. Keep only those where the requested `query`, if one was given, is a case-insensitive substring of `vacancy.title`, `vacancy.companyName` or `notes`. Ignore `activityStatus`: every record is active. `limit` defaults to 20 and `page` to 1. Reply with {"total": <number of records kept>, "page": <page>, "limit": <limit>, "applications": [<the records of that page, copied verbatim>]}.

[
 {
  "id": "app-1",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000001",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000001",
   "title": "Senior Frontend Engineer",
   "companyName": "Kestrel Labs",
   "link": "https://onetap.work/job/senior-frontend-engineer-cmevald00000000000000001/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-2",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000002",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000002",
   "title": "Senior React Developer",
   "companyName": "Orbitly",
   "link": "https://onetap.work/job/senior-react-developer-cmevald00000000000000002/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": {
    "min": 26000,
    "max": 32000,
    "currency": "PLN",
    "period": "month",
    "type": "B2B"
   },
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-3",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000003",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000003",
   "title": "Senior React Developer",
   "companyName": "Orbitly",
   "link": "https://onetap.work/job/senior-react-developer-cmevald00000000000000003/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-4",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000004",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000004",
   "title": "Senior TypeScript Engineer",
   "companyName": "Talentbridge",
   "link": "https://onetap.work/job/senior-typescript-engineer-cmevald00000000000000004/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-5",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000005",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000005",
   "title": "Senior Full Stack Engineer",
   "companyName": "Harbor Systems",
   "link": "https://onetap.work/job/senior-full-stack-engineer-cmevald00000000000000005/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-6",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000006",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000006",
   "title": "Frontend Developer",
   "companyName": "Quillon",
   "link": "https://onetap.work/job/frontend-developer-cmevald00000000000000006/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-7",
  "status": "SAVED",
  "notes": null,
  "vacancyId": "cmevald00000000000000007",
  "createdAt": "2026-11-20T10:00:00.000Z",
  "updatedAt": "2026-11-20T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000007",
   "title": "React Engineer",
   "companyName": "Nimbus Health",
   "link": "https://onetap.work/job/react-engineer-cmevald00000000000000007/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-11",
  "status": "APPLIED",
  "notes": "Applied 2026-10-28 via Traffit - \"Thank you for your application\". Resume: base resume.",
  "vacancyId": "cmevald00000000000000011",
  "createdAt": "2026-10-28T10:00:00.000Z",
  "updatedAt": "2026-10-28T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000011",
   "title": "Senior Frontend Developer",
   "companyName": "Kestrel Labs",
   "link": "https://onetap.work/job/senior-frontend-developer-cmevald00000000000000011/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-12",
  "status": "APPLIED",
  "notes": "Applied 2026-11-03 via Recruitee - \"Application received\". Resume: base resume.",
  "vacancyId": "cmevald00000000000000012",
  "createdAt": "2026-11-03T10:00:00.000Z",
  "updatedAt": "2026-11-03T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000012",
   "title": "Senior TypeScript Developer (Payments)",
   "companyName": "HireWave",
   "link": "https://onetap.work/job/senior-typescript-developer-(payments)-cmevald00000000000000012/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-13",
  "status": "INTERVIEW",
  "notes": "Technical interview booked for 2026-11-25.",
  "vacancyId": "cmevald00000000000000013",
  "createdAt": "2026-11-18T10:00:00.000Z",
  "updatedAt": "2026-11-18T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000013",
   "title": "Platform Engineer",
   "companyName": "Harbor Systems",
   "link": "https://onetap.work/job/platform-engineer-cmevald00000000000000013/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-14",
  "status": "REJECTED",
  "notes": "Rejected 2026-09-30 by e-mail, no feedback.",
  "vacancyId": "cmevald00000000000000014",
  "createdAt": "2026-09-30T10:00:00.000Z",
  "updatedAt": "2026-09-30T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000014",
   "title": "Backend Developer",
   "companyName": "Quillon",
   "link": "https://onetap.work/job/backend-developer-cmevald00000000000000014/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 },
 {
  "id": "app-15",
  "status": "APPLIED",
  "notes": null,
  "vacancyId": "cmevald00000000000000015",
  "createdAt": "2026-10-12T10:00:00.000Z",
  "updatedAt": "2026-10-12T10:00:00.000Z",
  "vacancy": {
   "id": "cmevald00000000000000015",
   "title": "Embedded Software Engineer",
   "companyName": "Lumen Robotics",
   "link": "https://onetap.work/job/embedded-software-engineer-cmevald00000000000000015/",
   "expiresAt": "2027-01-15T00:00:00.000Z",
   "salary": null,
   "source": {
    "kind": "justjoin.it"
   }
  }
 }
]

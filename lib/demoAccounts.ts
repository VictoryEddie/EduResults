export const DEMO_ACCOUNTS = {
  teacher: [
    { name: "Adewale Okafor", email: "adewale.okafor@eduresults.com", className: "JSS 1A" },
    { name: "Fatima Abdullahi", email: "fatima.abdullahi@eduresults.com", className: "SSS 2B" },
    { name: "Chidera Nwankwo", email: "chidera.nwankwo@eduresults.com", className: "Primary 5C" },
  ],
  parent: [
    {
      name: "Babatunde Adebayo",
      email: "babatunde.adebayo@demo.com",
      legacyEmails: ["babatunde.chukwudum@demo.com", "babatunde.chukudum@demo.com"],
    },
    { name: "Oluwaseun Balogun", email: "oluwaseun.balogun@demo.com" },
    { name: "Mubarak Omoregie", email: "mubarak.omoregie@demo.com" },
  ],
} as const;

export const DEMO_EMAILS = {
  teacher: DEMO_ACCOUNTS.teacher.map((account) => account.email),
  parent: DEMO_ACCOUNTS.parent.map((account) => account.email),
} as const;

export const DEFAULT_DEMO_ADMIN_EMAIL = "demo.admin@eduresults.com";

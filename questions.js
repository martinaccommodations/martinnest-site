// Martin Accommodations website: the questionnaires.
//
// THIS IS THE FILE TO EDIT when you want to change a question.
// Save the file, then refresh questionnaire.html in the browser.
//
// How it is laid out:
//   - Each questionnaire has an id, a name, and a list of questions.
//   - The one with the id "guest" is for people who stay at a property rather than
//     run one. It gets its own button, apart from the owners' buttons.
//   - Each question sits on its own line between { and }, and ends with a comma.
//   - "ask" is the question people read.
//   - "type" is the kind of answer:
//        "one"    pick one from a list
//        "many"   pick several from a list ("max" sets how many)
//        "short"  one line of typing
//        "long"   a bigger box for typing
//        "email"  an email address
//        "phone"  a phone number
//   - "options" is the list to pick from. Each option is in "quotes", with commas between.
//   - "required: true" means the form cannot be sent without an answer.
//
// Rules that keep the page working:
//   - Keep every piece of text inside "double quotes".
//   - Do not use a " mark inside the text itself. An apostrophe (') is fine.
//   - Keep the commas and the brackets as they are.
//   - Do not change an "id". The Google Sheet uses it to file the answers.
//   - If you change the words of a question later, the Sheet starts a new column for it.

// The line at the top of every questionnaire.
const INTRO = "We're building software for independent property owners. We aren't selling anything yet. Your answers go only to Martin Accommodations and are never sold or shared.";

// What people see after they send their answers.
const THANKS = "Thank you. Your answers are with us, and we read every one.";

// The third choice, for someone who owns both kinds: the words on its button,
// and the headings above each part of its questions.
const BOTH_WORDS = { button: "Both", first: "About your hotels and motels", second: "About your apartments", last: "About you" };

const QUESTIONNAIRES = [

  // ===== Questionnaire 1: Hotels and Motels =====
  {
    id: "hotel",
    name: "Hotels and Motels",
    questions: [
      { ask: "What is your role?", type: "one", required: true, options: ["Owner", "General manager", "Front desk", "Other"] },
      { ask: "What kind of property?", type: "one", required: true, options: ["Hotel", "Motel", "Inn or B&B", "Other"] },
      { ask: "How many rooms?", type: "one", options: ["Under 20", "20 to 49", "50 to 99", "100 or more"] },
      { ask: "Where is it? (City and state)", type: "short" },
      { ask: "What is the hardest part of running the property right now?", type: "long" },
      { ask: "Right now, about how many of your rooms have a guest staying a month or more?", type: "one", options: ["None", "A few", "About a quarter", "Half or more"] },
      { ask: "In the past year, has a guest left without paying or caused damage?", type: "one", options: ["No", "Once or twice", "Several times"] },
      { ask: "How is your front desk covered overnight?", type: "one", options: ["Staffed all night", "Owner or family on site", "Closed, with a phone number", "Guests check themselves in", "Other"] },
      { ask: "In the past year, which jobs have been hardest to keep filled?", type: "many", options: ["Housekeeping", "Front desk", "Night desk", "Maintenance", "None"] },
      { ask: "Besides the room, what do guests pay extra for at your property today?", type: "many", options: ["Snacks and drinks", "Breakfast or other food", "Laundry or dry cleaning", "Early check-in or late check-out", "Parking", "Pet fee", "Other", "Nothing"] },
      { ask: "What software or tools do you use today? Paper and spreadsheets count.", type: "short" },
      { ask: "May we contact you for a short conversation?", type: "one", options: ["Yes", "No"] },
      { ask: "Your name (only if yes)", type: "short" },
      { ask: "Your email (only if yes)", type: "email" },
      { ask: "Your phone (only if yes)", type: "phone" },
    ],
  },

  // ===== Questionnaire 2: Apartments =====
  {
    id: "apartments",
    name: "Apartments",
    questions: [
      { ask: "What is your role?", type: "one", required: true, options: ["Owner", "Property manager", "Leasing or office staff", "Other"] },
      { ask: "How many units do you own or manage?", type: "one", required: true, options: ["1 to 4", "5 to 19", "20 to 49", "50 to 99", "100 or more"] },
      { ask: "How many buildings or sites?", type: "one", options: ["1", "2 to 5", "More than 5"] },
      { ask: "Where are they? (City and state)", type: "short" },
      { ask: "What is the hardest part of running the property right now?", type: "long" },
      { ask: "Which of these take the most of your time? Pick up to three.", type: "many", max: 3, options: ["Finding and screening tenants", "Leases and renewals", "Collecting rent", "Accounting and bills", "Repair requests", "Keys and building entry", "Cleaning and turnover between tenants", "Reports and records"] },
      { ask: "What software or tools do you use today? Paper and spreadsheets count.", type: "long" },
      { ask: "What do you wish that software did better?", type: "long" },
      { ask: "Roughly what do you pay for software each month?", type: "one", options: ["Under $100", "$100 to $499", "$500 to $999", "$1,000 or more", "Not sure"] },
      { ask: "If tenants could open doors and send repair requests from a phone, would you want that?", type: "one", options: ["Yes", "Maybe", "No"] },
      { ask: "Anything you'd add about phone entry and repair requests?", type: "short" },
      { ask: "May we contact you for a short conversation?", type: "one", options: ["Yes", "No"] },
      { ask: "Your name (only if yes)", type: "short" },
      { ask: "Your email (only if yes)", type: "email" },
      { ask: "Your phone (only if yes)", type: "phone" },
    ],
  },

  // ===== Questionnaire 3: Guests =====
  {
    id: "guest",
    name: "Guests",
    questions: [
      { ask: "How often do you stay at hotels or motels?", type: "one", required: true, options: ["A few times a month", "A few times a year", "About once a year", "Rarely"] },
      { ask: "What do you usually stay for?", type: "many", options: ["Work", "Vacation", "Family or events", "Longer stays of a month or more", "Other"] },
      { ask: "Think of the best stay you remember. What made it stand out?", type: "long" },
      { ask: "Now the worst one. What went wrong?", type: "long" },
      { ask: "What happened next? Did you or the property do anything about it?", type: "long" },
      { ask: "What do you expect every hotel to get right, whatever the price?", type: "long" },
      { ask: "What is the first thing you notice when you walk into your room?", type: "short" },
      { ask: "What has made you return to a place, or decide never to go back?", type: "long" },
      { ask: "During a stay, what have you had to leave the property for, or go without?", type: "many", options: ["Snacks or drinks", "A meal", "Toiletries or everyday items", "Laundry", "A ride", "Other", "Nothing"] },
      { ask: "Is there anything about your stays we should have asked?", type: "long" },
      { ask: "May we contact you for a short conversation?", type: "one", options: ["Yes", "No"] },
      { ask: "Your name (only if yes)", type: "short" },
      { ask: "Your email (only if yes)", type: "email" },
      { ask: "Your phone (only if yes)", type: "phone" },
    ],
  },

];

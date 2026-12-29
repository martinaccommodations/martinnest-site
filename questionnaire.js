// Martin Accommodations website: what the questionnaire page does.
//
// 1. Shows a button for each questionnaire in questions.js, plus "Both",
//    and a separate button for guests (people who are not property owners)
// 2. Builds the questions on the page for the one that is picked
// 3. Sends the answers to the Google Sheet
//
// To change a question, edit questions.js, not this file.


// The web address that receives the answers and writes them into the Google Sheet.
// While this is empty the page is in TEST MODE: nothing is sent anywhere.
const SEND_TO = 'https://script.google.com/macros/s/AKfycbyhC-H_Q63O7kX0AKZmpTJ5eSHIjOlgjqW-UsmQNi0PHHEuEyDvh1k96UM23Q8E8v6dyg/exec';


const pickArea = document.getElementById('q-pick');
const formArea = document.getElementById('q-form-area');
const doneArea = document.getElementById('q-done');
const form = document.getElementById('q-form');
const questionsBox = document.getElementById('q-questions');
const note = document.getElementById('q-note');
const sendButton = document.getElementById('q-send');

let current = null;   // the questionnaire that is picked

// The questionnaire for people who are not property owners. It has its own
// button under the owners' buttons, and its own heading and opening line.
const GUEST_ID = 'guest';
const GUEST_WORDS = {
  invite: 'Not a property owner? We want to hear from you too.',
  title: 'Tell us about where you stay and where you live.',
  intro: "We're working on solutions for the places people stay and live, and your experience there matters as much as an owner's. We aren't selling anything. Your answers go only to Martin Accommodations and are never sold or shared. About five minutes, and you can skip any question."
};

// Headings that break the guests' questions into parts. Each one sits above
// the question whose words it is listed under. If that question is reworded
// in questions.js, its heading simply stops showing until it is matched here.
const GUEST_PARTS = {
  'How often do you stay at hotels or motels?': 'Your stays',
  'Which of these have you used at a hotel or motel?': 'What a stay could offer',
  'Where do you live?': 'Where you live',
  'May we contact you for a short conversation?': 'About you'
};

// A choice such as "None of these" or "Nothing" cannot be ticked together with the others.
function standsAlone(option) { return /^(none|nothing)\b/i.test(option); }
const OWNER_FORMS = QUESTIONNAIRES.filter(function (q) { return q.id !== GUEST_ID; });
const formTitle = document.getElementById('q-title-form');
const OWNER_TITLE = formTitle.textContent;

document.getElementById('q-intro-pick').textContent = INTRO;
document.getElementById('q-intro-form').textContent = INTRO;
document.getElementById('q-thanks').textContent = THANKS;


// ---------- 0. "Both": for someone who owns both kinds of property ----------
//
// This is put together from the questionnaires in questions.js, so there is
// nothing extra to keep up to date. It shows the first set of questions, then
// the second set. Questions that are the same at the END of both sets (may we
// contact you, name, email, phone) are asked only once, at the bottom.

// The words come from BOTH_WORDS in questions.js.
const WORDS = typeof BOTH_WORDS !== 'undefined' ? BOTH_WORDS : { button: 'Both', first: '', second: '', last: '' };

function sameQuestion(a, b) {
  return a.ask === b.ask && a.type === b.type &&
    JSON.stringify(a.options || []) === JSON.stringify(b.options || []);
}

// Turns a plain questionnaire into the list the page builds from.
// Each entry says which questionnaire(s) the answer belongs to.
function entriesFor(questionnaire) {
  return questionnaire.questions.map(function (question) {
    return { question: question, forms: [questionnaire.id] };
  });
}

function makeBoth() {
  if (OWNER_FORMS.length !== 2) return null;
  const first = OWNER_FORMS[0];
  const second = OWNER_FORMS[1];

  // How many questions at the end are the same in both
  let shared = 0;
  while (shared < first.questions.length && shared < second.questions.length &&
         sameQuestion(first.questions[first.questions.length - 1 - shared],
                      second.questions[second.questions.length - 1 - shared])) {
    shared += 1;
  }

  const entries = [];
  [first, second].forEach(function (questionnaire, place) {
    const own = questionnaire.questions.slice(0, questionnaire.questions.length - shared);
    own.forEach(function (question, number) {
      entries.push({
        question: question,
        forms: [questionnaire.id],
        heading: number === 0 ? (place === 0 ? WORDS.first : WORDS.second) : ''
      });
    });
  });
  first.questions.slice(first.questions.length - shared).forEach(function (question, number) {
    entries.push({
      question: question,
      forms: [first.id, second.id],
      heading: number === 0 ? WORDS.last : ''
    });
  });

  return { id: 'both', name: WORDS.button, entries: entries };
}

const BOTH = makeBoth();
function choiceFor(questionnaire) {
  const entries = entriesFor(questionnaire);
  if (questionnaire.id === GUEST_ID) {
    entries.forEach(function (entry) { entry.heading = GUEST_PARTS[entry.question.ask] || ''; });
  }
  return { id: questionnaire.id, name: questionnaire.name, entries: entries };
}
const CHOICES = OWNER_FORMS.map(choiceFor);
if (BOTH) CHOICES.push(BOTH);
const GUEST_FORM = QUESTIONNAIRES.find(function (q) { return q.id === GUEST_ID; });
if (GUEST_FORM) CHOICES.push(choiceFor(GUEST_FORM));


// ---------- 1. The buttons that choose a questionnaire ----------

CHOICES.forEach(function (questionnaire) {
  const link = document.createElement('a');
  link.className = 'q-choice';
  link.href = '#' + questionnaire.id;
  link.textContent = questionnaire.name;
  const guest = questionnaire.id === GUEST_ID;
  document.getElementById(guest ? 'q-guest-choices' : 'q-choices').appendChild(link);
  if (guest) {
    document.getElementById('q-guest-invite').textContent = GUEST_WORDS.invite;
    document.getElementById('q-guest').hidden = false;
  }
});

document.getElementById('q-change').addEventListener('click', function (event) {
  event.preventDefault();
  location.hash = '';
});

// The end of the web address says which questionnaire to show,
// for example questionnaire.html#hotel. That also means you can send
// someone a link that opens straight on their questionnaire.
function showFromAddress() {
  const id = location.hash.replace('#', '');
  const found = CHOICES.find(function (q) { return q.id === id; });

  doneArea.hidden = true;
  if (found) {
    if (found !== current) buildForm(found);
    pickArea.hidden = true;
    formArea.hidden = false;
  } else {
    pickArea.hidden = false;
    formArea.hidden = true;
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', showFromAddress);


// ---------- 2. Building the questions ----------

function buildForm(questionnaire) {
  current = questionnaire;
  document.getElementById('q-name').textContent = questionnaire.name;
  const guest = questionnaire.id === GUEST_ID;
  formTitle.textContent = guest ? GUEST_WORDS.title : OWNER_TITLE;
  document.getElementById('q-intro-form').textContent = guest ? GUEST_WORDS.intro : INTRO;
  questionsBox.textContent = '';
  note.textContent = '';

  questionnaire.entries.forEach(function (entry, number) {
    const question = entry.question;
    const name = 'q' + number;

    // A heading that starts a new part of the "Both" questionnaire
    if (entry.heading) {
      const heading = document.createElement('h2');
      heading.className = 'q-part';
      heading.textContent = entry.heading;
      questionsBox.appendChild(heading);
    }

    if (question.type === 'one' || question.type === 'many') {
      // A list to pick from
      const group = document.createElement('fieldset');
      group.className = 'q-question';
      const title = document.createElement('legend');
      title.textContent = question.ask;
      group.appendChild(title);

      question.options.forEach(function (option) {
        const label = document.createElement('label');
        label.className = 'q-option';
        const input = document.createElement('input');
        input.type = question.type === 'one' ? 'radio' : 'checkbox';
        input.name = name;
        input.value = option;
        if (question.type === 'one' && question.required) input.required = true;
        const text = document.createElement('span');
        text.textContent = option;
        label.appendChild(input);
        label.appendChild(text);
        group.appendChild(label);
      });

      // Ticking "None of these" clears the others, and ticking another clears it.
      if (question.type === 'many') {
        group.addEventListener('change', function (event) {
          const changed = event.target;
          if (!changed.checked) return;
          group.querySelectorAll('input').forEach(function (box) {
            if (box !== changed && standsAlone(box.value) !== standsAlone(changed.value)) box.checked = false;
            if (box !== changed && standsAlone(changed.value)) box.checked = false;
          });
        });
      }

      // "Pick up to three": once the limit is reached, the other boxes switch off.
      if (question.type === 'many' && question.max) {
        group.addEventListener('change', function () {
          const boxes = group.querySelectorAll('input');
          const picked = group.querySelectorAll('input:checked').length;
          boxes.forEach(function (box) {
            box.disabled = !box.checked && picked >= question.max;
          });
        });
      }

      questionsBox.appendChild(group);

    } else {
      // A box to type in
      const wrap = document.createElement('div');
      wrap.className = 'q-question';
      const label = document.createElement('label');
      label.textContent = question.ask;
      label.htmlFor = name;

      let input;
      if (question.type === 'long') {
        input = document.createElement('textarea');
        input.rows = 4;
      } else {
        input = document.createElement('input');
        input.type = question.type === 'email' ? 'email' : question.type === 'phone' ? 'tel' : 'text';
      }
      input.id = name;
      input.name = name;
      input.maxLength = 3000;
      if (question.required) input.required = true;

      wrap.appendChild(label);
      wrap.appendChild(input);
      questionsBox.appendChild(wrap);
    }
  });
}


// ---------- 3. Sending the answers ----------

form.addEventListener('submit', function (event) {
  event.preventDefault();

  const filled = new FormData(form);
  // One set of answers for each questionnaire. For "Both" there are two sets,
  // and the questions asked once (name, email...) go into each of them.
  const sets = {};
  current.entries.forEach(function (entry, number) {
    entry.forms.forEach(function (formId) {
      if (!sets[formId]) sets[formId] = {};
      sets[formId][entry.question.ask] = filled.getAll('q' + number).join(', ');
    });
  });
  const formIds = Object.keys(sets);

  // The hidden box was filled in, so this is a robot. Say thanks and send nothing.
  if (filled.get('website')) { showThanks(); return; }

  if (!SEND_TO) {
    note.textContent = 'Test mode: the form works, but the answers were not sent anywhere yet.';
    console.log('Answers that would be sent:', sets);
    return;
  }

  sendButton.disabled = true;
  note.textContent = 'Sending...';

  Promise.all(formIds.map(function (formId) {
    return fetch(SEND_TO, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ form: formId, answers: sets[formId] })
    });
  })).then(function () {
    showThanks();
  }).catch(function () {
    sendButton.disabled = false;
    note.textContent = 'That did not go through. Please check your connection and try again.';
  });
});

function showThanks() {
  form.reset();
  sendButton.disabled = false;
  note.textContent = '';
  pickArea.hidden = true;
  formArea.hidden = true;
  doneArea.hidden = false;
  window.scrollTo(0, 0);
  document.getElementById('q-thanks').focus();
}

showFromAddress();

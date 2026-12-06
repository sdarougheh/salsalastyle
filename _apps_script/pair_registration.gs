/**
 * "With a Friend" pair registration — Google Apps Script side.
 *
 * NOT part of the built site (Jekyll ignores _-prefixed folders). This is the
 * code for the Apps Script project behind SCRIPT_URL in registration_friend.md
 * (Sheet → Extensions → Apps Script).
 *
 * WHICH project: five of them are called "salsalastyle" in the Apps Script
 * dashboard and only one is deployed. The live one is project
 * 1PjuYSuxG9GpjVKgrwC3RUvDFK9xWO1xGRmUX_KU5bA8WecdUFCwY65pL, bound to the
 * spreadsheet "Classes 2025" (the name is historical; it is the current
 * season's intake). Check Deploy → Manage deployments and match the
 * deployment id against SCRIPT_URL before editing anything - the others look
 * identical and changing them does nothing.
 *
 * The code here spans two files in that project: doPost and
 * sendConfirmationEmail live in Code.gs, the pair helpers in
 * pair_registration.gs. Paste each part into the file it came from. Nothing on /registration_friend works
 * until this is pasted in AND re-deployed as a NEW VERSION of the EXISTING
 * deployment (Deploy → Manage deployments → pencil → Version: New version).
 *
 * What the pair form posts:
 *
 *   { type: "pair",
 *     classes: ["Beginners New Year 2027"],
 *     discount: "20%",
 *     amount: 1080, currency: "DKK",          // total for both, one payment
 *     people: [ {name, email, role, young, amount, dob, street, postcode, city}, ... ],
 *     comments, referral, recaptchaToken }
 *
 * It writes ONE ROW PER PERSON to 'Registrations' — the same 8 columns as a
 * normal registration, plus 4 more:
 *
 *   I  Pair ID       shared id — this is the column that links the two rows
 *   J  Pair Partner  the other person's name, for reading the sheet by eye
 *   K  Discount      "20%"
 *   L  Amount Due    that person's own price: 480 under 30, 600 for 30+
 *
 * Since New Year 2027 the pair price depends on age (30+ prices include VAT), so
 * the pair form asks "under 30" per person and, when ticked, the same date of
 * birth and address as the normal form; they land in C and M-P as there.
 * (Before that, C was left blank and L was the total split evenly.)
 *
 * The Pair ID is returned to the browser and shown on the success page as the
 * MobilePay reference, so one incoming payment can be matched to both rows.
 *
 * ---
 *
 * An ORDINARY registration writes the same 8 columns, plus four more for
 * anyone who ticks "I am under 30 years old" on the form:
 *
 *   M  Date of birth  YYYY-MM-DD, straight from a date input
 *   N  Street         street and number
 *   O  Postcode
 *   P  City
 *
 * Columns I-L are padded empty on those rows, so both layouts stay aligned and
 * an address can never land under "Pair ID". The four labels are the ones
 * _db/enrich.py already recognises, so a CSV of these columns imports with no
 * renaming.
 *
 * Why here and not on the details form: SKAT wants a name, address and date of
 * birth to evidence the under-30 VAT exemption, and asking the people who
 * claim it, at the moment they claim it, beats chasing them by email later.
 * The fields are `required` in the browser while they are visible; this script
 * deliberately does not reject a row for missing details, because losing a
 * registration is worse than filing an incomplete one.
 */

/**
 * Replaces the existing doPost. The only change is the `data.type === 'pair'`
 * branch after the sheet is opened — everything else is untouched.
 */
function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    // Verify reCAPTCHA. The secrets are read from Script Properties rather than
    // written here: this file lives in a public repository, and the key that
    // used to sit on the next line was readable by anyone for as long as it
    // did. Set them in the editor under Project Settings -> Script properties.
    //
    //   RECAPTCHA_SECRET      the current key's secret
    //   RECAPTCHA_SECRET_OLD  optional, and only during a key rotation
    //
    // A token is minted for ONE site key, and a secret only verifies tokens
    // from its own pair - so during a rotation the pages and the script would
    // otherwise have to change in the same instant. Trying both secrets in
    // turn removes that: tokens from either key pair verify, in whichever
    // order the two deploys happen to land. Delete RECAPTCHA_SECRET_OLD once
    // the new key is confirmed working, so there is one live key again.
    var props = PropertiesService.getScriptProperties();
    var secrets = [props.getProperty('RECAPTCHA_SECRET'),
                   props.getProperty('RECAPTCHA_SECRET_OLD')]
                  .filter(function(secret) { return !!secret; });

    // Fail closed. No secret must not mean "let everyone through".
    if (!secrets.length) {
      return ContentService
        .createTextOutput(JSON.stringify({'result': 'error',
          'error': 'Server misconfigured: RECAPTCHA_SECRET is not set'}))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var recaptchaUrl = 'https://www.google.com/recaptcha/api/siteverify';
    var verified = false;

    for (var i = 0; i < secrets.length && !verified; i++) {
      var options = {
        'method': 'post',
        'payload': {
          'secret': secrets[i],
          'response': data.recaptchaToken
        }
      };

      var response = UrlFetchApp.fetch(recaptchaUrl, options);
      var result = JSON.parse(response.getContentText());
      verified = !!result.success && result.score >= 0.3;
    }

    if (!verified) {
      return ContentService
        .createTextOutput(JSON.stringify({'result': 'error', 'error': 'Spam detected'}))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Write to spreadsheet (your original working code)
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Registrations');
    var timestamp = new Date();

    // "With a friend" signup: both people arrive in one request and are written
    // as two linked rows, then both get a confirmation email.
    if (data.type === 'pair') {
      var pairId = handlePairRegistration_(data, sheet, timestamp);

      try {
        data.people.forEach(function(person, i) {
          sendConfirmationEmail({
            name: person.name,
            email: person.email,
            classes: data.classes,
            role: person.role,
            comments: data.comments,
            young: person.young || '',
            // Extra context in case you want a pair-specific email later.
            pairId: pairId,
            pairPartner: data.people[1 - i].name,
            amountDue: data.amount
          });
        });
      } catch(emailError) {
        Logger.log('Pair email failed but registration succeeded: ' + emailError.toString());
      }

      return ContentService
        .createTextOutput(JSON.stringify({'result': 'success', 'pairId': pairId}))
        .setMimeType(ContentService.MimeType.JSON);
    }

    ensureDetailsHeaders_(sheet);

    data.classes.forEach(function(className) {
      sheet.appendRow([
        timestamp,
        data.name,
        data.young,
        data.email,
        className,
        // Lead/follow is chosen per class since New Year 2027 (`roles`, keyed by
        // class); `role` is the single-role fallback older forms send.
        (data.roles && data.roles[className]) || data.role,
        data.comments,
        data.referral || '',         // ← postcard/campaign referral
        '', '', '', '',              // I-L — the pair columns, empty here
        data.dob || '',              // M — under-30 details, blank otherwise
        data.street || '',           // N
        data.postcode || '',         // O
        data.city || ''              // P
      ]);

      // The form posts YYYY-MM-DD, but a spreadsheet renders a date in its own
      // locale once it decides the cell is one - and a CSV export then carries
      // that rendering, which is exactly the DD/MM vs MM/DD ambiguity
      // _db/enrich.py has to guess at. Pinning the format keeps it ISO on
      // screen and in every export.
      sheet.getRange(sheet.getLastRow(), 13).setNumberFormat('yyyy-mm-dd');
    });

    // Try to send email, but don't let it break registration if it fails
    try {
      sendConfirmationEmail(data);
    } catch(emailError) {
      Logger.log('Email failed but registration succeeded: ' + emailError.toString());
      // Continue anyway - registration is more important than email
    }

    return ContentService
      .createTextOutput(JSON.stringify({'result': 'success'}))
      .setMimeType(ContentService.MimeType.JSON);

  } catch(error) {
    return ContentService
      .createTextOutput(JSON.stringify({'result': 'error', 'error': error.toString()}))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Writes the two linked rows and returns the shared pair id.
 * Same column order as a normal registration, with the four pair columns
 * appended — so the sheet stays readable either way.
 */
function handlePairRegistration_(data, sheet, timestamp) {
  // Defaulted, so the row is stamped correctly no matter where in doPost the
  // pair branch sits — passing doPost's own timestamp just keeps the two rows
  // identical to the millisecond.
  timestamp = timestamp || new Date();

  var people = data.people || [];
  if (people.length !== 2) {
    throw new Error('A pair registration needs exactly two people');
  }
  for (var i = 0; i < 2; i++) {
    if (!people[i] || !people[i].name || !people[i].email) {
      throw new Error('Both people need a name and an email');
    }
  }

  var pairId = 'P-' + Utilities.getUuid().replace(/-/g, '').substring(0, 6).toUpperCase();
  var className = (data.classes || []).join(', ');
  // From New Year 2027 each person's price depends on age (30+ includes VAT), so
  // the form sends a per-person amount. Older payloads without one fall back to
  // splitting the total evenly.
  var evenSplit = data.amount ? (Number(data.amount) / 2) : '';

  ensurePairHeaders_(sheet);
  ensureDetailsHeaders_(sheet);

  people.forEach(function(person, idx) {
    sheet.appendRow([
      timestamp,
      person.name,
      person.young || '',          // C — under-30, asked per person since New Year 2027
      person.email,
      className,
      person.role,
      data.comments,
      data.referral || '',
      pairId,                      // I — links the two rows
      people[1 - idx].name,        // J
      data.discount || '',         // K
      person.amount ? Number(person.amount) : evenSplit,   // L
      person.dob || '',            // M — under-30 details, blank otherwise
      person.street || '',         // N
      person.postcode || '',       // O
      person.city || ''            // P
    ]);
    sheet.getRange(sheet.getLastRow(), 13).setNumberFormat('yyyy-mm-dd');
  });

  return pairId;
}

/**
 * Labels columns I–L in the header row, once. Skipped entirely if row 1 holds
 * data rather than headers (a real registration always starts with a Date in
 * column A), so an unlabelled sheet is never corrupted.
 */
function ensurePairHeaders_(sheet) {
  var labels = ['Pair ID', 'Pair Partner', 'Discount', 'Amount Due'];

  if (sheet.getLastRow() === 0) return;
  if (sheet.getRange(1, 1).getValue() instanceof Date) return;   // row 1 is data

  var range = sheet.getRange(1, 9, 1, labels.length);
  var current = range.getValues()[0];
  var needsLabels = current.some(function(v, i) {
    return String(v).trim() !== labels[i];
  });
  if (needsLabels) {
    range.setValues([labels]);
  }
}

/** Labels columns M–P, the under-30 details. */
function ensureDetailsHeaders_(sheet) {
  ensureHeaderLabels_(sheet, 13, ['Date of birth', 'Street', 'Postcode', 'City']);
}

/**
 * Writes `labels` into row 1 from `startCol` on, once. Skipped entirely if row
 * 1 holds data rather than headers (a real registration always starts with a
 * Date in column A), so an unlabelled sheet is never corrupted. Shared with
 * ensurePairHeaders_ above, which labels I–L the same way.
 */
function ensureHeaderLabels_(sheet, startCol, labels) {
  if (sheet.getLastRow() === 0) return;
  if (sheet.getRange(1, 1).getValue() instanceof Date) return;   // row 1 is data

  var range = sheet.getRange(1, startCol, 1, labels.length);
  var current = range.getValues()[0];
  var needsLabels = current.some(function(v, i) {
    return String(v).trim() !== labels[i];
  });
  if (needsLabels) {
    range.setValues([labels]);
  }
}


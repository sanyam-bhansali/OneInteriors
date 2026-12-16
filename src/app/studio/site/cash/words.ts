/**
 * Petty cash in site mode, in English, Hindi and Marathi (16 Dec 2026: it
 * stayed in English whatever the supervisor had picked). FIRST DRAFT, like
 * the rest of site mode (../words.ts).
 */

import { translator, type Lang, type Tx } from '@/modules/i18n/site';

const CASH_WORDS = {
  h1: { en: 'Petty cash', hi: 'छोटे खर्च के पैसे', mr: 'किरकोळ खर्चाचे पैसे' },
  signIn: { en: 'Sign in to your studio to see your petty cash.', hi: 'अपना हिसाब देखने के लिए स्टूडियो में साइन इन करें।', mr: 'तुमचा हिशेब पाहण्यासाठी स्टुडिओत साइन इन करा.' },
  with: { en: 'With me now', hi: 'अभी मेरे पास', mr: 'आत्ता माझ्याकडे' },
  sums: { en: 'Given {given} · spent {spent}', hi: 'मिले {given} · खर्च {spent}', mr: 'मिळाले {given} · खर्च {spent}' },
  over: { en: 'you have spent more than you were given', hi: 'मिले पैसों से ज़्यादा खर्च हुआ है', mr: 'मिळालेल्या पैशांपेक्षा जास्त खर्च झाला आहे' },
  sent: { en: 'Money sent to you', hi: 'आपको भेजे गए पैसे', mr: 'तुम्हाला पाठवलेले पैसे' },
  by: { en: 'by {name}', hi: '{name} ने दिए', mr: '{name} यांनी दिले' },
  mark: { en: 'Mark received', hi: 'मिल गए', mr: 'मिळाले' },
  mine: { en: 'My expenses', hi: 'मेरे खर्च', mr: 'माझे खर्च' },
  rejected: { en: 'rejected by accounts', hi: 'अकाउंट्स ने मंज़ूर नहीं किया', mr: 'अकाउंट्सने मंजूर केले नाही' },
  checking: { en: 'accounts will check it', hi: 'अकाउंट्स इसे देखेंगे', mr: 'अकाउंट्स हे तपासतील' },
  received: { en: 'Received', hi: 'मिले हुए पैसे', mr: 'मिळालेले पैसे' },
  put: { en: 'Put in an expense', hi: 'खर्च डालें', mr: 'खर्च टाका' },
  amount: { en: 'Amount (₹)', hi: 'रकम (₹)', mr: 'रक्कम (₹)' },
  project: { en: 'Project', hi: 'प्रोजेक्ट', mr: 'प्रोजेक्ट' },
  pick: { en: 'Pick the project', hi: 'प्रोजेक्ट चुनें', mr: 'प्रोजेक्ट निवडा' },
  mySites: { en: 'My sites', hi: 'मेरी साइट', mr: 'माझ्या साइट' },
  otherSites: { en: 'Other sites', hi: 'दूसरी साइट', mr: 'इतर साइट' },
  what: { en: 'What for', hi: 'किस चीज़ के लिए', mr: 'कशासाठी' },
  whatPh: { en: 'Hinges and screws', hi: 'कब्ज़े और स्क्रू', mr: 'बिजागऱ्या आणि स्क्रू' },
  day: { en: 'Day', hi: 'तारीख', mr: 'तारीख' },
  bill: { en: 'Bill photo, from the camera or the gallery (needed)', hi: 'बिल की फ़ोटो, कैमरे या गैलरी से (ज़रूरी)', mr: 'बिलाचा फोटो, कॅमेरा किंवा गॅलरीतून (आवश्यक)' },
  preparing: { en: 'Getting the photo ready…', hi: 'फ़ोटो तैयार हो रही है…', mr: 'फोटो तयार होत आहे…' },
  saving: { en: 'Saving…', hi: 'सेव हो रहा है…', mr: 'सेव्ह होत आहे…' },
  spend: { en: 'Mark spent', hi: 'खर्च सेव करें', mr: 'खर्च सेव्ह करा' },
} satisfies Record<string, Tx>;

export const cashWords = (lang: Lang) => translator(lang, CASH_WORDS);
export type CashT = ReturnType<typeof cashWords>;

/** What petty-cash/store.ts answers, by its English words; anything else shows as it came. */
const SAID: Record<string, { hi: string; mr: string }> = {
  'Saved.': { hi: 'सेव हो गया।', mr: 'सेव्ह झाले.' },
  'Saved. Accounts will take a look at it.': { hi: 'सेव हो गया। अकाउंट्स इसे देखेंगे।', mr: 'सेव्ह झाले. अकाउंट्स हे तपासतील.' },
  'Marked received.': { hi: 'मिल गए, दर्ज हुआ।', mr: 'मिळाले, नोंद झाली.' },
  'That is not waiting for you to mark received. Reload the page.': { hi: 'यह अब बाकी नहीं है। पेज फिर से खोलें।', mr: 'हे आता बाकी नाही. पेज पुन्हा उघडा.' },
  'Sign in to your studio.': { hi: 'अपने स्टूडियो में साइन इन करें।', mr: 'तुमच्या स्टुडिओत साइन इन करा.' },
  'Write the amount in rupees, like 450.': { hi: 'रकम रुपयों में लिखें, जैसे 450।', mr: 'रक्कम रुपयांत लिहा, जसे 450.' },
  'Pick the project it was spent on.': { hi: 'जिस प्रोजेक्ट पर खर्च हुआ वह चुनें।', mr: 'ज्या प्रोजेक्टवर खर्च झाला तो निवडा.' },
  'Say what it was for, like "Hinges and screws".': { hi: 'किस चीज़ के लिए था लिखें, जैसे "कब्ज़े और स्क्रू"।', mr: 'कशासाठी होते ते लिहा, जसे "बिजागऱ्या आणि स्क्रू".' },
  'Take a photo of the bill. It is needed.': { hi: 'बिल की फ़ोटो लें। यह ज़रूरी है।', mr: 'बिलाचा फोटो काढा. तो आवश्यक आहे.' },
};

export const cashSaid = (lang: Lang, text: string): string => (lang === 'en' ? text : (SAID[text]?.[lang] ?? text));

/**
 * The words of the client's Home, and of Warranty and service, in English,
 * Hindi and Marathi (16 Dec 2026: half of one and most of the other stayed in
 * English whatever the client picked). Used through `useSiteT`.
 *
 * FIRST DRAFT, like the rest (i18n-dict.ts): a native speaker checks the Hindi
 * and Marathi. Answers that come from the server (an error, what a claim was
 * decided on) are still English.
 */

import type { Lang, Tx } from '@/modules/i18n/site';

/** Dates in the chosen language, always with the digits the rest of the app uses. */
export const localeOf = (lang: Lang): string => (lang === 'en' ? 'en-IN' : `${lang}-IN-u-nu-latn`);

export const HOME_WORDS = {
  morning: { en: 'Good morning', hi: 'सुप्रभात', mr: 'शुभ सकाळ' },
  afternoon: { en: 'Good afternoon', hi: 'नमस्ते', mr: 'नमस्कार' },
  evening: { en: 'Good evening', hi: 'शुभ संध्या', mr: 'शुभ संध्याकाळ' },
  notifications: { en: 'Notifications', hi: 'सूचनाएँ', mr: 'सूचना' },
  photoAlt: { en: 'Your home, from the latest site update', hi: 'आपका घर, साइट के ताज़ा अपडेट से', mr: 'तुमचे घर, साइटच्या ताज्या अपडेटमधून' },
  oneThing: { en: 'Your one thing today', hi: 'आज आपका एक काम', mr: 'आज तुमचे एक काम' },
  working: { en: '{studio} is working on your home', hi: '{studio} आपके घर पर काम कर रहा है', mr: '{studio} तुमच्या घरावर काम करत आहे' },
  waits: { en: '{studio} waits for this before the next step.', hi: 'अगले कदम से पहले {studio} इसका इंतज़ार कर रहा है।', mr: 'पुढच्या टप्प्याआधी {studio} याची वाट पाहत आहे.' },
  waitsNext: { en: '{studio} waits for this before the next step: {next}.', hi: 'अगले कदम से पहले {studio} इसका इंतज़ार कर रहा है: {next}।', mr: 'पुढच्या टप्प्याआधी {studio} याची वाट पाहत आहे: {next}.' },
  doIt: { en: 'Do it now', hi: 'अभी करें', mr: 'आत्ता करा' },
  seeProject: { en: 'See your project', hi: 'अपना प्रोजेक्ट देखें', mr: 'तुमचा प्रोजेक्ट पाहा' },
  shortcuts: { en: 'Shortcuts', hi: 'शॉर्टकट', mr: 'शॉर्टकट' },
  site: { en: 'On site', hi: 'साइट पर', mr: 'साइटवर' },
  'site.last': { en: 'Last update {day}', hi: 'पिछला अपडेट {day}', mr: 'शेवटचे अपडेट {day}' },
  'site.none': { en: 'Photos from every working day', hi: 'हर कामकाजी दिन की फ़ोटो', mr: 'प्रत्येक कामाच्या दिवसाचे फोटो' },
  project: { en: 'Your project', hi: 'आपका प्रोजेक्ट', mr: 'तुमचा प्रोजेक्ट' },
  'project.pct': { en: '{n}% done', hi: '{n}% पूरा', mr: '{n}% पूर्ण' },
  'project.none': { en: 'Every step and payment', hi: 'हर कदम और भुगतान', mr: 'प्रत्येक टप्पा आणि पेमेंट' },
  documents: { en: 'Documents', hi: 'दस्तावेज़', mr: 'कागदपत्रे' },
  'documents.sub': { en: 'Quotation, drawings, receipts', hi: 'कोटेशन, ड्रॉइंग, रसीदें', mr: 'कोटेशन, ड्रॉइंग, पावत्या' },
  snags: { en: 'Snags', hi: 'कमियाँ (स्नैग)', mr: 'त्रुटी (स्नॅग)' },
  'snags.sub': { en: 'Photograph anything that is not right', hi: 'जो ठीक न लगे उसकी फ़ोटो लें', mr: 'जे बरोबर वाटत नाही त्याचा फोटो काढा' },
  stages: { en: 'Your home, stage by stage', hi: 'आपका घर, चरण दर चरण', mr: 'तुमचे घर, टप्प्याटप्प्याने' },
  'stages.link': { en: 'Project', hi: 'प्रोजेक्ट', mr: 'प्रोजेक्ट' },
  done: { en: 'Done', hi: 'पूरा', mr: 'पूर्ण' },
  now: { en: 'In progress', hi: 'चल रहा है', mr: 'सुरू आहे' },
  next: { en: 'Next', hi: 'आगे', mr: 'पुढे' },
} satisfies Record<string, Tx>;

/** The stages by their key, as Home's list shows them: the same names as STAGE_SHORT (project-view.ts). */
export const STAGE_WORDS: Record<string, Tx> = {
  DESIGN: { en: 'Design', hi: 'डिज़ाइन', mr: 'डिझाइन' },
  PRODUCTION: { en: 'Factory', hi: 'फ़ैक्टरी', mr: 'फॅक्टरी' },
  SITE: { en: 'Site work', hi: 'साइट का काम', mr: 'साइटचे काम' },
  INSTALL: { en: 'Install', hi: 'फ़िटिंग', mr: 'बसवणे' },
  FINISH: { en: 'Finish', hi: 'फ़िनिशिंग', mr: 'फिनिशिंग' },
  HANDOVER: { en: 'Handover', hi: 'हैंडओवर', mr: 'हँडओव्हर' },
};

export const AFTERCARE_WORDS = {
  meta: { en: 'After your handover', hi: 'हैंडओवर के बाद', mr: 'हँडओव्हरनंतर' },
  h1: { en: 'Warranty and service', hi: 'वारंटी और सर्विस', mr: 'वॉरंटी आणि सर्व्हिस' },
  before: {
    en: 'Once your home is handed over, you raise warranty claims and book service visits here.',
    hi: 'घर मिलने के बाद आप यहाँ वारंटी क्लेम कर सकते हैं और सर्विस विज़िट बुक कर सकते हैं।',
    mr: 'घर ताब्यात मिळाल्यावर तुम्ही इथे वॉरंटी क्लेम करू शकता आणि सर्व्हिस व्हिजिट बुक करू शकता.',
  },
  notOpen: { en: 'This is not open for your project yet.', hi: 'यह अभी आपके प्रोजेक्ट के लिए खुला नहीं है।', mr: 'हे अजून तुमच्या प्रोजेक्टसाठी सुरू नाही.' },
  offline: { en: 'No connection. Try again.', hi: 'इंटरनेट नहीं है। फिर कोशिश करें।', mr: 'इंटरनेट नाही. पुन्हा प्रयत्न करा.' },
  failed: { en: 'That did not go through.', hi: 'यह नहीं हो पाया।', mr: 'हे झाले नाही.' },
  paidBooked: { en: 'Paid. Your visit is booked; you will see it below.', hi: 'भुगतान हो गया। आपकी विज़िट बुक हो गई, नीचे दिखेगी।', mr: 'पेमेंट झाले. तुमची व्हिजिट बुक झाली, ती खाली दिसेल.' },
  notPaid: {
    en: 'The payment did not go through, so the visit is not booked. Pick a slot and try again.',
    hi: 'भुगतान नहीं हुआ, इसलिए विज़िट बुक नहीं हुई। समय चुनकर फिर कोशिश करें।',
    mr: 'पेमेंट झाले नाही, म्हणून व्हिजिट बुक झाली नाही. वेळ निवडून पुन्हा प्रयत्न करा.',
  },
  'tab.warranty': { en: 'Warranty claim', hi: 'वारंटी क्लेम', mr: 'वॉरंटी क्लेम' },
  'tab.service': { en: 'Service visit', hi: 'सर्विस विज़िट', mr: 'सर्व्हिस व्हिजिट' },
  seePayments: { en: 'See your payments', hi: 'अपने भुगतान देखें', mr: 'तुमची पेमेंट पाहा' },
  visits: { en: 'Your visits', hi: 'आपकी विज़िट', mr: 'तुमच्या व्हिजिट' },
  claims: { en: 'Your warranty claims', hi: 'आपके वारंटी क्लेम', mr: 'तुमचे वॉरंटी क्लेम' },
  covered: { en: 'Covered, raised as a snag', hi: 'वारंटी में है, स्नैग दर्ज हुआ', mr: 'वॉरंटीत आहे, स्नॅग नोंदवला' },
  notCovered: { en: 'Not covered', hi: 'वारंटी में नहीं', mr: 'वॉरंटीत नाही' },
  refunded: { en: 'refunded', hi: 'पैसे लौटाए', mr: 'पैसे परत केले' },
  pay: { en: 'Pay {amount}', hi: '{amount} भरें', mr: '{amount} भरा' },
  free: { en: 'Free', hi: 'मुफ़्त', mr: 'मोफत' },
  was: { en: 'was {amount}', hi: 'पहले {amount}', mr: 'आधी {amount}' },
  'state.held': { en: 'Waiting for payment', hi: 'भुगतान बाकी', mr: 'पेमेंट बाकी' },
  'state.booked': { en: 'Booked', hi: 'बुक है', mr: 'बुक आहे' },
  'state.done': { en: 'Done', hi: 'पूरा', mr: 'पूर्ण' },
  'state.expired': { en: 'Not paid in time', hi: 'समय पर भुगतान नहीं हुआ', mr: 'वेळेत पेमेंट झाले नाही' },
  'state.cancelled': { en: 'Cancelled', hi: 'रद्द', mr: 'रद्द' },
  'w.open': {
    en: 'It covers manufacturing defects in your modular woodwork. Tell us what is wrong and add photos; we check it straight away.',
    hi: 'इसमें आपके मॉड्यूलर वुडवर्क की बनावट की कमियाँ आती हैं। क्या गड़बड़ है बताएँ और फ़ोटो जोड़ें; हम तुरंत जाँचते हैं।',
    mr: 'यात तुमच्या मॉड्युलर वुडवर्कमधल्या बनावटीच्या त्रुटी येतात. काय बिघडले ते सांगा आणि फोटो जोडा; आम्ही लगेच तपासतो.',
  },
  'w.until': { en: 'Your warranty runs to {day}.', hi: 'आपकी वारंटी {day} तक है।', mr: 'तुमची वॉरंटी {day} पर्यंत आहे.' },
  'w.area': { en: 'What is it about', hi: 'यह किस बारे में है', mr: 'हे कशाबद्दल आहे' },
  'w.wrong': { en: 'What is wrong', hi: 'क्या गड़बड़ है', mr: 'काय बिघडले आहे' },
  'w.ph': { en: 'The kitchen drawer next to the hob does not close', hi: 'हॉब के पास वाली किचन की दराज़ बंद नहीं होती', mr: 'हॉबजवळचा किचनचा ड्रॉवर बंद होत नाही' },
  'w.photo': { en: 'Photo {n}', hi: 'फ़ोटो {n}', mr: 'फोटो {n}' },
  'w.add': { en: 'Add photos', hi: 'फ़ोटो जोड़ें', mr: 'फोटो जोडा' },
  'w.addMore': { en: 'Add another photo', hi: 'एक और फ़ोटो जोड़ें', mr: 'आणखी एक फोटो जोडा' },
  'w.checking': { en: 'Checking…', hi: 'जाँच रहे हैं…', mr: 'तपासत आहोत…' },
  'w.send': { en: 'Raise warranty claim', hi: 'वारंटी क्लेम करें', mr: 'वॉरंटी क्लेम करा' },
  's.none': { en: '{studio} has not opened service visits yet.', hi: '{studio} ने अभी सर्विस विज़िट शुरू नहीं की हैं।', mr: '{studio} ने अजून सर्व्हिस व्हिजिट सुरू केल्या नाहीत.' },
  's.free': {
    en: 'Your first service visit is free when you book it within 30 days of the handover. Pick a slot and book.',
    hi: 'हैंडओवर के 30 दिन के अंदर बुक करने पर पहली सर्विस विज़िट मुफ़्त है। समय चुनकर बुक करें।',
    mr: 'हँडओव्हरपासून 30 दिवसांत बुक केल्यास पहिली सर्व्हिस व्हिजिट मोफत आहे. वेळ निवडून बुक करा.',
  },
  's.freeUntil': {
    en: 'Your first service visit is free when you book it within 30 days of the handover (until {day}). Pick a slot and book.',
    hi: 'हैंडओवर के 30 दिन के अंदर ({day} तक) बुक करने पर पहली सर्विस विज़िट मुफ़्त है। समय चुनकर बुक करें।',
    mr: 'हँडओव्हरपासून 30 दिवसांत ({day} पर्यंत) बुक केल्यास पहिली सर्व्हिस व्हिजिट मोफत आहे. वेळ निवडून बुक करा.',
  },
  's.paid': {
    en: 'Each kind of visit has a fixed visiting charge. Pick a slot and pay it; the visit is booked once it is paid.',
    hi: 'हर तरह की विज़िट का तय शुल्क है। समय चुनें और भुगतान करें; भुगतान होते ही विज़िट बुक हो जाती है।',
    mr: 'प्रत्येक प्रकारच्या व्हिजिटचे ठरलेले शुल्क आहे. वेळ निवडा आणि पेमेंट करा; पेमेंट झाले की व्हिजिट बुक होते.',
  },
  's.kind': { en: 'Kind of work', hi: 'काम का प्रकार', mr: 'कामाचा प्रकार' },
  's.what': { en: 'What needs doing', hi: 'क्या करना है', mr: 'काय करायचे आहे' },
  's.ph': { en: 'The LED strip in the wardrobe stopped working', hi: 'वॉर्डरोब की LED पट्टी बंद हो गई है', mr: 'वॉर्डरोबमधली LED पट्टी बंद पडली आहे' },
  's.day': { en: 'Day', hi: 'दिन', mr: 'दिवस' },
  's.time': { en: 'Time', hi: 'समय', mr: 'वेळ' },
  's.full': { en: 'full', hi: 'भर गया', mr: 'भरले' },
  's.notReady': { en: 'Paying for a visit is not switched on yet.', hi: 'विज़िट का भुगतान अभी शुरू नहीं हुआ है।', mr: 'व्हिजिटचे पेमेंट अजून सुरू झालेले नाही.' },
  's.booking': { en: 'Booking…', hi: 'बुक कर रहे हैं…', mr: 'बुक करत आहोत…' },
  's.bookFree': { en: 'Book free visit', hi: 'मुफ़्त विज़िट बुक करें', mr: 'मोफत व्हिजिट बुक करा' },
  's.payBook': { en: 'Pay and book', hi: 'भुगतान करके बुक करें', mr: 'पेमेंट करून बुक करा' },
  's.payBookAmount': { en: 'Pay {amount} and book', hi: '{amount} भरकर बुक करें', mr: '{amount} भरून बुक करा' },
  's.booked': { en: 'Booked: {when}. Your free visit after the handover.', hi: 'बुक हो गई: {when}। हैंडओवर के बाद की आपकी मुफ़्त विज़िट।', mr: 'बुक झाली: {when}. हँडओव्हरनंतरची तुमची मोफत व्हिजिट.' },
} satisfies Record<string, Tx>;

/** Service categories, warranty areas and why a claim is not open yet arrive in English (aftercare/rules.ts); one ops renamed or added stays as they wrote it. */
const LABELS: Record<string, { hi: string; mr: string }> = {
  'Your warranty starts when you sign off the handover. Until then, raise problems under Snags.': {
    hi: 'हैंडओवर पर साइन-ऑफ़ करने पर आपकी वारंटी शुरू होती है। तब तक कोई कमी हो तो "कमियाँ (स्नैग)" में बताएँ।',
    mr: 'हँडओव्हरवर साइन-ऑफ केल्यावर तुमची वॉरंटी सुरू होते. तोपर्यंत काही त्रुटी असेल तर "त्रुटी (स्नॅग)" मध्ये सांगा.',
  },
  'Your warranty has ended. Please raise a service request.': {
    hi: 'आपकी वारंटी खत्म हो गई है। कृपया सर्विस विज़िट बुक करें।',
    mr: 'तुमची वॉरंटी संपली आहे. कृपया सर्व्हिस व्हिजिट बुक करा.',
  },
  Carpentry: { hi: 'कारपेंट्री', mr: 'सुतारकाम' },
  Painting: { hi: 'पेंटिंग', mr: 'रंगकाम' },
  Electrical: { hi: 'बिजली का काम', mr: 'इलेक्ट्रिकल' },
  Wallpaper: { hi: 'वॉलपेपर', mr: 'वॉलपेपर' },
  Plumbing: { hi: 'प्लंबिंग', mr: 'प्लंबिंग' },
  'False ceiling and tiles': { hi: 'फ़ॉल्स सीलिंग और टाइल', mr: 'फॉल्स सीलिंग आणि टाइल' },
  'Something else': { hi: 'कुछ और', mr: 'दुसरे काही' },
  'Modular woodwork: a defect in the board or the build': { hi: 'मॉड्यूलर वुडवर्क: बोर्ड या बनावट में कमी', mr: 'मॉड्युलर वुडवर्क: बोर्ड किंवा बनावटीत त्रुटी' },
  'Laminate, edge banding or finish lifting on modular woodwork': { hi: 'मॉड्यूलर वुडवर्क पर लैमिनेट, एज बैंडिंग या फ़िनिश उखड़ना', mr: 'मॉड्युलर वुडवर्कवरील लॅमिनेट, एज बँडिंग किंवा फिनिश निघणे' },
  'Hinges, channels, drawer slides, lift-ups and handles': { hi: 'कब्ज़े, चैनल, दराज़ की स्लाइड, लिफ़्ट-अप और हैंडल', mr: 'बिजागऱ्या, चॅनेल, ड्रॉवर स्लाइड, लिफ्ट-अप आणि हँडल' },
  'Loose screws, doors or drawers slightly out of line': { hi: 'ढीले स्क्रू, दरवाज़े या दराज़ थोड़े टेढ़े', mr: 'सैल स्क्रू, दरवाजे किंवा ड्रॉवर थोडे वाकडे' },
  'Swelling from water or damp, termites or pests': { hi: 'पानी या सीलन से फूलना, दीमक या कीड़े', mr: 'पाणी किंवा ओलाव्याने फुगणे, वाळवी किंवा कीड' },
  'Damage from use, wear or fading': { hi: 'इस्तेमाल से नुकसान, घिसना या रंग उड़ना', mr: 'वापरामुळे नुकसान, झीज किंवा रंग उडणे' },
  'Wall paint and putty': { hi: 'दीवार का पेंट और पुट्टी', mr: 'भिंतीचा रंग आणि पुट्टी' },
  'Lights, LEDs, switches and wiring': { hi: 'लाइट, LED, स्विच और वायरिंग', mr: 'लाइट, LED, स्विच आणि वायरिंग' },
  'Taps, sinks and water': { hi: 'नल, सिंक और पानी', mr: 'नळ, सिंक आणि पाणी' },
  'False ceiling, tiles and civil work': { hi: 'फ़ॉल्स सीलिंग, टाइल और सिविल काम', mr: 'फॉल्स सीलिंग, टाइल आणि सिव्हिल काम' },
  'Glass and mirrors': { hi: 'काँच और शीशे', mr: 'काच आणि आरसे' },
  'Curtains, blinds and decor': { hi: 'पर्दे, ब्लाइंड और सजावट', mr: 'पडदे, ब्लाइंड आणि सजावट' },
  'Appliances: chimney, hob, oven, geyser': { hi: 'उपकरण: चिमनी, हॉब, ओवन, गीज़र', mr: 'उपकरणे: चिमणी, हॉब, ओव्हन, गीझर' },
};

export const labelIn = (lang: Lang, label: string): string => (lang === 'en' ? label : (LABELS[label]?.[lang] ?? label));

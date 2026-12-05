import type { Tx } from '@/modules/i18n/site';

/** Site mode · one project's page (owner, 5 Dec 2026). */
export const PROJECT_WORDS = {
  back: { en: 'Back to my sites', hi: 'मेरी साइट पर वापस', mr: 'माझ्या साइटवर परत' },
  'info.h': { en: 'Project', hi: 'प्रोजेक्ट', mr: 'प्रोजेक्ट' },
  'info.client': { en: 'Client', hi: 'क्लाइंट', mr: 'क्लायंट' },
  'info.phone': { en: 'Phone', hi: 'फ़ोन', mr: 'फोन' },
  'info.society': { en: 'Society', hi: 'सोसायटी', mr: 'सोसायटी' },
  'info.area': { en: 'Area', hi: 'इलाका', mr: 'परिसर' },
  'info.size': { en: 'Home', hi: 'घर', mr: 'घर' },
  'info.start': { en: 'Started', hi: 'शुरुआत', mr: 'सुरुवात' },
  'info.handover': { en: 'Handover', hi: 'हैंडओवर', mr: 'हँडओव्हर' },
  'stages.h': { en: 'Stages', hi: 'चरण', mr: 'टप्पे' },
  'stages.none': { en: 'No stages planned yet.', hi: 'अभी कोई चरण तय नहीं है।', mr: 'अजून टप्पे ठरलेले नाहीत.' },
  'pay.h': { en: 'Payment stages', hi: 'भुगतान चरण', mr: 'पेमेंट टप्पे' },
  'pay.none': { en: 'No payment stages signed in the app yet.', hi: 'ऐप में अभी कोई भुगतान चरण साइन नहीं हुआ।', mr: 'अॅपमध्ये अजून पेमेंट टप्पे साइन झालेले नाहीत.' },
  'pay.paid': { en: 'Paid', hi: 'भुगतान हुआ', mr: 'भरले' },
  'pay.part': { en: 'Part paid', hi: 'आंशिक', mr: 'अंशतः' },
  'pay.due': { en: 'Due', hi: 'बाकी', mr: 'बाकी' },
  'pay.later': { en: 'Later', hi: 'बाद में', mr: 'नंतर' },
  'pay.totals': { en: 'Total {total} · paid {paid} · balance {balance}', hi: 'कुल {total} · मिला {paid} · बाकी {balance}', mr: 'एकूण {total} · मिळाले {paid} · बाकी {balance}' },
  'quote.h': { en: 'What to make (quotation)', hi: 'क्या बनाना है (कोटेशन)', mr: 'काय बनवायचे (कोटेशन)' },
  'quote.none': { en: 'No signed quotation yet.', hi: 'अभी कोई साइन किया कोटेशन नहीं।', mr: 'अजून साइन केलेले कोटेशन नाही.' },
  'quote.noMoney': { en: 'items and sizes only', hi: 'सिर्फ़ आइटम और साइज़', mr: 'फक्त आयटम आणि मापे' },
  'docs.h': { en: 'Handover documents', hi: 'हैंडओवर दस्तावेज़', mr: 'हँडओव्हर कागदपत्रे' },
  'docs.none': { en: 'No final drawings yet.', hi: 'अभी कोई फाइनल ड्रॉइंग नहीं।', mr: 'अजून अंतिम ड्रॉइंग नाहीत.' },
  'docs.missing': { en: 'Still to come: {list}', hi: 'अभी आना बाकी: {list}', mr: 'अजून यायचे: {list}' },
} satisfies Record<string, Tx>;

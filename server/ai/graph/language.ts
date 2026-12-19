// Translate fixed text only. Callback actions and product data remain canonical.
const phrases = {
  'Browse categories': ['කාණ්ඩ බලන්න', 'வகைகளைப் பார்க்க', 'Categories balanna'],
  'New arrivals': ['නව නිෂ්පාදන', 'புதிய வரவுகள்', 'Aluth products'],
  'Special offers': ['විශේෂ දීමනා', 'சிறப்புச் சலுகைகள்', 'Offers balanna'],
  'Add to cart': ['කරත්තයට එක් කරන්න', 'கூடையில் சேர்க்க', 'Cart ekata danna'],
  'View cart': ['කරත්තය බලන්න', 'கூடையைப் பார்க்க', 'Cart eka balanna'],
  'Track order': ['ඇණවුම බලන්න', 'ஆர்டரைப் பார்க்க', 'Order eka balanna'],
  'Contact support': ['උදව් ලබාගන්න', 'உதவி பெற', 'Udaw ganna'],
  Checkout: ['ඇණවුම සකසන්න', 'ஆர்டர் செய்ய', 'Order eka hadanna'],
  'Clear cart': ['කරත්තය හිස් කරන්න', 'கூடையைக் காலி செய்ய', 'Cart eka clear karanna'],
  'Continue shopping': ['තවත් බලන්න', 'தொடர்ந்து வாங்க', 'Thawa balanna'],
  'Confirm order': ['ඇණවුම තහවුරු කරන්න', 'ஆர்டரை உறுதிப்படுத்த', 'Order eka confirm karanna'],
  'Cancel checkout': ['අවලංගු කරන්න', 'ரத்து செய்ய', 'Cancel karanna'],
  'Change address': ['ලිපිනය වෙනස් කරන්න', 'முகவரியை மாற்றவும்', 'Address eka wenas karanna'],
  'Change payment method': [
    'ගෙවීම් ක්‍රමය වෙනස් කරන්න',
    'கட்டண முறையை மாற்றவும்',
    'Payment method eka wenas karanna',
  ],
  'Back to review': ['නැවත ඇණවුම බලන්න', 'மீண்டும் சரிபார்க்கவும்', 'Order eka ayeth balanna'],
  'What’s the new delivery address?': [
    'නව බෙදාහැරීමේ ලිපිනය කුමක්ද?',
    'புதிய விநியோக முகவரி என்ன?',
    'Aluth delivery address eka mokakda?',
  ],
  'Which payment method would you like to use?': [
    'ඔබ ගෙවීමට කැමති කෙසේද?',
    'எப்படி பணம் செலுத்த விரும்புகிறீர்கள்?',
    'Kohomada gewanne?',
  ],
  'Are the address and payment method correct? Confirm or change them below.': [
    'ලිපිනය සහ ගෙවීම් ක්‍රමය නිවැරදිද? තහවුරු කරන්න හෝ වෙනස් කරන්න.',
    'முகவரியும் கட்டண முறையும் சரியா? உறுதிப்படுத்தவும் அல்லது மாற்றவும்.',
    'Address ekai payment method ekai harida? Confirm karanna nathnam wenas karanna.',
  ],
  'Edit details': ['විස්තර වෙනස් කරන්න', 'விவரங்களை மாற்ற', 'Details wenas karanna'],
  'Edit cart': ['කරත්තය වෙනස් කරන්න', 'கூடையை மாற்ற', 'Cart eka wenas karanna'],
  'Cash on delivery': ['ලැබුණු පසු ගෙවන්න', 'பொருள் கிடைத்ததும் பணம் செலுத்த', 'Labunama gewanna'],
  'Manual payment': ['වෙනත් ගෙවීමක්', 'கைமுறை கட்டணம்', 'Manual payment'],
  'What would you like to explore?': [
    'ඔබට අවශ්‍ය කුමක්ද?',
    'என்ன பார்க்க விரும்புகிறீர்கள்?',
    'Monawada balanna one?',
  ],
  'What name should we use for delivery?': [
    'ඔබේ නම කුමක්ද?',
    'உங்கள் பெயர் என்ன?',
    'Oyage nama mokakda?',
  ],
  'What’s your phone number?': [
    'ඔබේ දුරකථන අංකය කුමක්ද?',
    'உங்கள் தொலைபேசி எண் என்ன?',
    'Phone number eka kiyanna.',
  ],
  'What’s your delivery address?': [
    'භාණ්ඩ යැවිය යුතු ලිපිනය කුමක්ද?',
    'உங்கள் முகவரி என்ன?',
    'Delivery address eka kiyanna.',
  ],
  'How would you like to pay?': [
    'ඔබ ගෙවීමට කැමති කෙසේද?',
    'எப்படி பணம் செலுத்த விரும்புகிறீர்கள்?',
    'Kohomada gewanne?',
  ],
  'Your cart is empty.': ['ඔබේ කරත්තය හිස්ය.', 'உங்கள் கூடை காலியாக உள்ளது.', 'Cart eka his.'],
  'Welcome! How can I help?': [
    'ආයුබෝවන්! මට ඔබට උදව් කළ හැක්කේ කෙසේද?',
    'வணக்கம்! நான் எப்படி உதவலாம்?',
    'Ayubowan! Kohomada udaw karanne?',
  ],
}
export function language(thread: any, text: string, preferred: string, action: string) {
  if (!action) {
    if (/[\u0d80-\u0dff]/u.test(text)) thread.language = 'Sinhala'
    else if (/[\u0b80-\u0bff]/u.test(text)) thread.language = 'Tamil'
    else if (/\b(ayubowan|kohomada|kiyada|thiyenawada|balanna)\b/i.test(text))
      thread.language = 'Singlish'
  }
  const index = ['Sinhala', 'Tamil', 'Singlish'].indexOf(thread.language || preferred)
  return (s: string) => phrases[s]?.[index] || s
}

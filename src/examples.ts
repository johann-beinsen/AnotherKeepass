// Grey example text in empty fields while editing: shows what goes in and in which format
// ("1234 1234 1234 1234", "MM/YY"). Never saved. Built-in fields go by their key; the fields of
// the templates (Wi-Fi, licence, bank, server) are custom fields and go by their label, in any of
// the app's languages, so the example also shows after a language change.
import { type Field } from './model';
import { type Lang, type Strings, strings } from './i18n';

type Key =
  | 'username' | 'password' | 'website' | 'cardholder' | 'number' | 'expires' | 'cvc' | 'pin'
  | 'fullName' | 'firstName' | 'lastName' | 'company' | 'email' | 'phone' | 'address' | 'postalCode' | 'city' | 'country'
  | 'noteBody' | 'fSsid' | 'fSecurity' | 'fProduct' | 'fLicenseKey' | 'fVersion' | 'fHolder' | 'fIban' | 'fBic' | 'fHost' | 'fPort';

const EXAMPLES: Record<Lang, Record<Key, string>> = {
  en: {
    username: 'name@example.com or user name', password: 'Paste one or generate it on the right', website: 'https://example.com',
    cardholder: 'Full name as on the card', number: '1234 1234 1234 1234', expires: 'MM/YY', cvc: '123', pin: '1234',
    fullName: 'First and last name', firstName: 'Jane', lastName: 'Doe', company: 'Company or organisation',
    email: 'name@example.com', phone: '+1 555 123 4567', address: 'Street and house number', postalCode: '90210',
    city: 'Springfield', country: 'United States', noteBody: 'Text of the note',
    fSsid: 'Name of the Wi-Fi network', fSecurity: 'WPA2/WPA3', fProduct: 'Name of the software',
    fLicenseKey: 'XXXXX-XXXXX-XXXXX-XXXXX', fVersion: '1.0', fHolder: 'First and last name',
    fIban: 'GB29 NWBK 6016 1331 9268 19', fBic: 'ABCDGB2LXXX', fHost: 'server.example.com or 192.0.2.10', fPort: '22',
  },
  de: {
    username: 'name@example.com oder Benutzername', password: 'Einfügen oder rechts erzeugen', website: 'https://example.com',
    cardholder: 'Vollständiger Name wie auf der Karte', number: '1234 1234 1234 1234', expires: 'MM/JJ', cvc: '123', pin: '1234',
    fullName: 'Vor- und Nachname', firstName: 'Max', lastName: 'Mustermann', company: 'Firma oder Organisation',
    email: 'name@example.com', phone: '+49 170 1234567', address: 'Straße und Hausnummer', postalCode: '12345',
    city: 'Berlin', country: 'Deutschland', noteBody: 'Text der Notiz',
    fSsid: 'Name des WLANs', fSecurity: 'WPA2/WPA3', fProduct: 'Name der Software',
    fLicenseKey: 'XXXXX-XXXXX-XXXXX-XXXXX', fVersion: '1.0', fHolder: 'Vor- und Nachname',
    fIban: 'DE89 3704 0044 0532 0130 00', fBic: 'ABCDDEFFXXX', fHost: 'server.example.com oder 192.0.2.10', fPort: '22',
  },
  fr: {
    username: 'nom@example.com ou identifiant', password: 'Collez-le ou générez-le à droite', website: 'https://example.com',
    cardholder: 'Nom complet comme sur la carte', number: '1234 1234 1234 1234', expires: 'MM/AA', cvc: '123', pin: '1234',
    fullName: 'Prénom et nom', firstName: 'Marie', lastName: 'Dupont', company: 'Entreprise ou organisation',
    email: 'nom@example.com', phone: '+33 6 12 34 56 78', address: 'Numéro et rue', postalCode: '75001',
    city: 'Paris', country: 'France', noteBody: 'Texte de la note',
    fSsid: 'Nom du réseau Wi-Fi', fSecurity: 'WPA2/WPA3', fProduct: 'Nom du logiciel',
    fLicenseKey: 'XXXXX-XXXXX-XXXXX-XXXXX', fVersion: '1.0', fHolder: 'Prénom et nom',
    fIban: 'FR76 3000 6000 0112 3456 7890 189', fBic: 'ABCDFRPPXXX', fHost: 'serveur.example.com ou 192.0.2.10', fPort: '22',
  },
  es: {
    username: 'nombre@example.com o usuario', password: 'Pégala o genérala a la derecha', website: 'https://example.com',
    cardholder: 'Nombre completo como en la tarjeta', number: '1234 1234 1234 1234', expires: 'MM/AA', cvc: '123', pin: '1234',
    fullName: 'Nombre y apellidos', firstName: 'María', lastName: 'García', company: 'Empresa u organización',
    email: 'nombre@example.com', phone: '+34 612 345 678', address: 'Calle y número', postalCode: '28001',
    city: 'Madrid', country: 'España', noteBody: 'Texto de la nota',
    fSsid: 'Nombre de la red wifi', fSecurity: 'WPA2/WPA3', fProduct: 'Nombre del programa',
    fLicenseKey: 'XXXXX-XXXXX-XXXXX-XXXXX', fVersion: '1.0', fHolder: 'Nombre y apellidos',
    fIban: 'ES91 2100 0418 4502 0005 1332', fBic: 'ABCDESMMXXX', fHost: 'servidor.example.com o 192.0.2.10', fPort: '22',
  },
};

const isKey = (k: string): k is Key => k in EXAMPLES.en;
const LABELED: (Key & keyof Strings)[] = ['fSsid', 'fSecurity', 'fProduct', 'fLicenseKey', 'fVersion', 'fHolder', 'fIban', 'fBic', 'fHost', 'fPort'];

/** The template field a custom label belongs to, in any language. */
function labelKey(label: string): Key | undefined {
  const l = label.trim().toLowerCase();
  return LABELED.find(k => Object.values(strings).some(s => s[k].toLowerCase() === l));
}

/** Example text for an empty field, '' where there is none. */
export function exampleFor(lang: Lang, f: Field): string {
  const key = f.key && isKey(f.key) ? f.key : f.label ? labelKey(f.label) : undefined;
  return key ? (EXAMPLES[lang] ?? EXAMPLES.en)[key] : '';
}

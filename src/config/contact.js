// Datos de contacto para pedir acceso a la app (se muestran en la pantalla de inicio de sesión).
// Cámbialos aquí si cambian.

export const CONTACT = {
  // Celular de Perú: se muestra como "958 875 176"; WhatsApp y la llamada usan el +51
  phone: '958875176',
  phoneIntl: '+51958875176',
  whatsappText: 'Hola, quiero acceso a CodeSoft Fútbol.',
  emails: ['dchumanlluen@gmail.com', 'sidernet25@gmail.com'],
  emailSubject: 'Acceso a CodeSoft Fútbol',
};

export const formatPhone = (p) => p.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');

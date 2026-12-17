import nodemailer from 'nodemailer';

let transporter;

const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.hostinger.com',
      port: process.env.SMTP_PORT || 465,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true, // true for 465
      family: 4, // Force IPv4 to prevent ENETUNREACH on Render
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
      
      // Add timeouts to prevent hanging indefinitely
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });
  }
  return transporter;
};

const sendOTPEmail = async (toEmail, otp) => {
  try {
    const mailOptions = {
      from: `"Kosmico Wellness" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject: `Your Kosmico Wellness Verification Code`,
      text: `Welcome to Kosmico Wellness!\n\nPlease use the following code to complete your registration. This code is valid for 10 minutes:\n\n${otp}\n\nIf you did not request this, please ignore this email.\n\nBest regards,\nKosmico Wellness Team`,
      html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
</head>
<body style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px;">
  <div style="background-color: #ffffff; padding: 20px; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #ddd; border-radius: 8px;">
    <h2 style="color: #4A5568; text-align: center;">Welcome to Kosmico Wellness</h2>
    <p>Thank you for starting your wellness journey with us.</p>
    <p>Please use the following verification code to complete your registration. This code is valid for 10 minutes:</p>
    <div style="background: #edf2f7; padding: 15px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 5px; margin: 20px 0; border-radius: 6px; color: #2d3748;">
      ${otp}
    </div>
    <p>If you did not request this, please safely ignore this email.</p>
    <br />
    <p>Best regards,</p>
    <p><strong>Kosmico Wellness Team</strong></p>
  </div>
</body>
</html>`,
    };

    const info = await getTransporter().sendMail(mailOptions);
    console.log(`✅ Signup OTP sent successfully to ${toEmail}. Message ID: ${info.messageId}`);
  } catch (error) {
    console.error(`❌ Error sending Signup OTP to ${toEmail}:`, error);
    throw error;
  }
};

const sendLoginOTP = async (toEmail, otp) => {
  try {
    const mailOptions = {
      from: `"Kosmico Wellness" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject: `Your Kosmico Wellness Login Code`,
      text: `Hello,\n\nPlease use the following code to verify your login to your Kosmico Wellness account. This code is valid for 10 minutes:\n\n${otp}\n\nIf you did not attempt to log in, please secure your account.\n\nBest regards,\nKosmico Wellness Team`,
      html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
</head>
<body style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px;">
  <div style="background-color: #ffffff; padding: 20px; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #ddd; border-radius: 8px;">
    <h2 style="color: #2B6CB0; text-align: center;">Secure Login</h2>
    <p>Hello,</p>
    <p>Please use the following code to verify your login. This code is valid for <strong>10 minutes</strong>:</p>
    <div style="background: #EBF8FF; padding: 15px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 5px; margin: 20px 0; border-radius: 6px; color: #2B6CB0; border: 1px solid #BEE3F8;">
      ${otp}
    </div>
    <p style="color: #718096; font-size: 14px;">If you did not attempt to log in, please ignore this email and ensure your account is secure.</p>
    <br />
    <p>Best regards,</p>
    <p><strong>Kosmico Wellness Team</strong></p>
  </div>
</body>
</html>`,
    };

    const info = await getTransporter().sendMail(mailOptions);
    console.log(`✅ Login OTP sent successfully to ${toEmail}. Message ID: ${info.messageId}`);
  } catch (error) {
    console.error(`❌ Error sending Login OTP to ${toEmail}:`, error);
    throw error;
  }
};

const sendAdminForgotPasswordOTP = async (toEmail, otp) => {
  try {
    const mailOptions = {
      from: `"Kosmico Wellness" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject: `Kosmico Wellness - Admin Password Reset`,
      text: `Hello,\n\nWe received a request to reset the password for your Admin account.\n\nPlease use the following code to reset your password. This code is valid for 10 minutes:\n\n${otp}\n\nIf you did not request a password reset, please ignore this email.\n\nBest regards,\nKosmico Wellness Team`,
      html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
</head>
<body style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px;">
  <div style="background-color: #ffffff; padding: 20px; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #ddd; border-radius: 8px;">
    <h2 style="color: #E53E3E; text-align: center;">Admin Password Reset</h2>
    <p>Hello,</p>
    <p>We received a request to reset the password for your Admin account.</p>
    <p>Please use the following code to reset your password. This code is valid for <strong>10 minutes</strong>:</p>
    <div style="background: #FFF5F5; padding: 15px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 5px; margin: 20px 0; border-radius: 6px; color: #E53E3E; border: 1px solid #FEB2B2;">
      ${otp}
    </div>
    <p style="color: #718096; font-size: 14px;">If you did not request a password reset, please safely ignore this email.</p>
    <br />
    <p>Best regards,</p>
    <p><strong>Kosmico Wellness Team</strong></p>
  </div>
</body>
</html>`,
    };

    const info = await getTransporter().sendMail(mailOptions);
    console.log(`✅ Admin Forgot Password OTP sent successfully to ${toEmail}. Message ID: ${info.messageId}`);
  } catch (error) {
    console.error(`❌ Error sending Admin Forgot Password OTP to ${toEmail}:`, error);
    throw error;
  }
};

const sendContentReportAlertEmail = async ({ report, reporter, reportedUser }) => {
  try {
    const adminEmail = process.env.ADMIN_ALERT_EMAIL || process.env.EMAIL_USER;
    if (!adminEmail || !process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      console.warn('⚠️ [ContentReport] Admin email alert skipped: SMTP credentials or admin email not configured.');
      return;
    }

    const mailOptions = {
      from: `"Kosmico Moderation" <${process.env.EMAIL_USER}>`,
      to: adminEmail,
      subject: `[Action Required within 24h] Content Reported (${report.content_type}) - ID ${report.content_id}`,
      text: `A user has reported objectionable content.\n\nReport ID: ${report._id}\nContent Type: ${report.content_type}\nContent ID: ${report.content_id}\nReason: ${report.reason}\nDetails: ${report.details || 'N/A'}\nReporter: ${reporter?.name || 'User'} (${reporter?._id})\nReported User: ${reportedUser?.name || 'Unknown'} (${report.reported_user_id || 'N/A'})\nSubmitted At: ${report.created_at}\n\nPlease review and take action within 24 hours per App Store Guideline 1.2.`,
    };

    const info = await getTransporter().sendMail(mailOptions);
    console.log(`✅ [ContentReport] Admin alert email sent (${info.messageId})`);
  } catch (error) {
    console.error('❌ [ContentReport] Failed to send admin alert email:', error.message);
  }
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendPartnerInquiryAlertEmail = async (partner) => {
  try {
    const adminEmail = process.env.PARTNER_ALERT_EMAIL || process.env.ADMIN_ALERT_EMAIL || process.env.EMAIL_USER;
    if (!adminEmail || !process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      console.warn('⚠️ [PartnerInquiry] Admin email alert skipped: SMTP credentials or admin email not configured.');
      return;
    }

    const extraEntries = partner.extraFields && typeof partner.extraFields === 'object'
      ? Object.entries(partner.extraFields)
      : [];

    const textExtra = extraEntries.length > 0
      ? `\nAdditional Fields:\n${extraEntries.map(([k, v]) => `- ${k}: ${v}`).join('\n')}`
      : '';

    const htmlExtraRows = extraEntries
      .map(([k, v]) => `<tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">${escapeHtml(k)}</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(v)}</td></tr>`)
      .join('');

    const mailOptions = {
      from: `"Kosmico Partner Desk" <${process.env.EMAIL_USER}>`,
      to: adminEmail,
      replyTo: partner.email || undefined,
      subject: `New Partner Application: ${partner.name}${partner.companyName ? ` (${partner.companyName})` : ''}`,
      text: `A new partner form submission has been received.\n\nApplication ID: ${partner._id}\nName: ${partner.name}\nCompany Name: ${partner.companyName || 'N/A'}\nCity: ${partner.city || 'N/A'}\nState: ${partner.state || 'N/A'}\nCountry: ${partner.country || 'N/A'}\nZip Code: ${partner.pincode || 'N/A'}\nEmail: ${partner.email || 'N/A'}\nPhone: ${partner.phoneNumber || 'N/A'}\nPartner Type: ${partner.partnerType || 'General'}\nWebsite: ${partner.website || 'N/A'}\nGST Number: ${partner.gstNumber || 'N/A'}\nMessage: ${partner.message || 'N/A'}${textExtra}\nSubmitted At: ${partner.createdAt || new Date().toISOString()}`,
      html: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px;">
  <div style="background-color: #ffffff; padding: 20px; color: #333; max-width: 640px; margin: 0 auto; border: 1px solid #ddd; border-radius: 8px;">
    <h2 style="color: #2B6CB0; margin-top: 0;">New Website Partner Application</h2>
    <table style="width:100%; border-collapse: collapse; margin-top: 12px;">
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Name</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.name)}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Company Name</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.companyName || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">City</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.city || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">State</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.state || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Country</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.country || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Zip Code</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.pincode || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Email</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.email || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Phone</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.phoneNumber || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Partner Type</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.partnerType || 'General')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Website</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.website || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">GST Number</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.gstNumber || 'N/A')}</td></tr>
      <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Message</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(partner.message || 'N/A')}</td></tr>
      ${htmlExtraRows}
    </table>
    <p style="color:#718096;font-size:12px;margin-top:16px;">Application ID: ${escapeHtml(partner._id)}</p>
  </div>
</body>
</html>`
    };

    const info = await getTransporter().sendMail(mailOptions);
    console.log(`✅ [PartnerInquiry] Admin alert email sent (${info.messageId})`);
  } catch (error) {
    console.error('❌ [PartnerInquiry] Failed to send admin alert email:', error.message);
  }
};

export { sendOTPEmail, sendLoginOTP, sendAdminForgotPasswordOTP, sendContentReportAlertEmail, sendPartnerInquiryAlertEmail };

import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import OTP from '../models/OTP.js';
import Saveaddress from '../models/Saveaddress.js';
import Notification from '../models/Notification.js';
import AppConfig from '../models/AppConfig.js';
import StepLog from '../models/StepLog.js';
import fs from 'fs';
import path from 'path';
import { sendOTPEmail, sendLoginOTP } from '../config/emailService.js';
import { sendSMSOTP, sendSMSLoginOTP } from '../config/smsService.js';
import { compareVersions } from '../utils/versionCheck.js';

// Helper: Get user's today's exact steps from StepLog
const getUserTodaySteps = async (userId) => {
  try {
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    const log = await StepLog.findOne({ user: userId, date: todayStr });
    return log ? (log.steps || 0) : 0;
  } catch (e) {
    return 0;
  }
};

// Helper function to save a Base64 image string to disk
const saveBase64Image = (base64String, req) => {
  try {
    const matches = base64String.match(/^data:image\/(\w+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return base64String;
    }
    const ext = matches[1];
    const data = matches[2];
    const buffer = Buffer.from(data, 'base64');
    const filename = `profile-${Date.now()}-${Math.floor(Math.random() * 1000)}.${ext}`;
    const uploadPath = path.join(process.cwd(), 'uploads', filename);
    fs.writeFileSync(uploadPath, buffer);
    const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
    return `${baseUrl}/uploads/${filename}`;
  } catch (err) {
    console.error("Error saving base64 profile image:", err.message);
    return base64String;
  }
};

const isEmail = (identifier) => {
  return /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/.test(identifier);
};

// Helper function to match phone variants (+91, 91, or 10 digits)
// Demo/Review credentials for App Store & Play Store review
const DEMO_PHONE_DIGITS = '9999999999';
const DEMO_EMAIL = 'apple.review@kosmicowellness.com';
const DEMO_OTP = '123456';

const isDemoAccount = (identifier) => {
  if (!identifier) return false;
  const str = identifier.toString().trim().toLowerCase();
  const digits = str.replace(/\D/g, '');
  return digits.endsWith(DEMO_PHONE_DIGITS) || str === DEMO_EMAIL;
};

const getPhoneVariants = (phone) => {
  if (!phone) return [];
  const str = phone.toString().trim();
  const digits = str.replace(/\D/g, '');
  const variants = new Set();
  variants.add(str);
  if (digits) {
    variants.add(digits);
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
    variants.add(last10);
    variants.add(`+91${last10}`);
    variants.add(`91${last10}`);
    variants.add(`+91 ${last10}`);
    variants.add(`+91-${last10}`);
    variants.add(`0${last10}`);
  }
  return Array.from(variants);
};

// Helper: Extract full name cleanly from any common payload alias
const extractFullName = (body = {}, nested = {}, query = {}) => {
  return (
    body.fullName ??
    body.full_name ??
    body.name ??
    body.userName ??
    nested.fullName ??
    nested.full_name ??
    nested.name ??
    nested.userName ??
    query.fullName ??
    query.name ??
    ''
  ).toString().trim();
};

// Helper: Fetch user's saved addresses safely (most recently updated first)
const getUserAddresses = async (userId) => {
  try {
    if (!userId) return [];
    return await Saveaddress.find({ user: userId }).sort({ updatedAt: -1 });
  } catch (e) {
    return [];
  }
};

// Generate JWT token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @desc    Register user (Step 1) - Send OTP to email or phone
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res, next) => {
  try {
    // We accept 'identifier' (which could be email or phone) or fallback to 'email' / 'phoneNumber'
    const identifier = (req.body.identifier || req.body.email || req.body.phoneNumber || '').toString().trim();
    const name = req.body.name !== undefined && req.body.name !== null ? req.body.name.toString().trim() : '';
    const gender = req.body.gender !== undefined && req.body.gender !== null ? req.body.gender.toString().trim() : '';
    const dobRaw = req.body.dateOfBirth ?? req.body.dob ?? '';
    const dateOfBirth = dobRaw !== null && dobRaw !== undefined ? dobRaw.toString().trim() : '';
    const password = req.body.password;

    console.log(`📥 Received register request for: ${identifier}`);

    if (!identifier) {
      res.status(400);
      throw new Error('Please enter email or phone number');
    }

    const isEmailIdentifier = isEmail(identifier);
    const query = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: getPhoneVariants(identifier) } };

    // Check if user already exists
    const userExists = await User.findOne(query);
    if (userExists) {
      res.status(400);
      throw new Error('User already exists with this ' + (isEmailIdentifier ? 'email' : 'phone number'));
    }

    // Demo reviewer bypass
    if (isDemoAccount(identifier)) {
      await OTP.deleteMany({
        ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: getPhoneVariants(identifier) } })
      });
      await OTP.create({
        name,
        otp: DEMO_OTP,
        purpose: 'register',
        ...(password ? { password } : {}),
        ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier }),
        createdAt: new Date(),
      });
      return res.status(200).json({ message: 'Demo OTP is ' + DEMO_OTP });
    }

    // Generate 6 digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Save pending registration with OTP in database (keep previous valid records within 10 min window)
    await OTP.create({
      name,
      gender,
      dateOfBirth,
      otp,
      purpose: 'register',
      ...(password ? { password } : {}),
      ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier }),
      createdAt: new Date(),
    });

    // Send OTP
    if (isEmailIdentifier) {
      await sendOTPEmail(identifier, otp);
      res.status(200).json({ message: 'OTP sent to email. Please verify.' });
    } else {
      await sendSMSOTP(identifier, otp);
      res.status(200).json({ message: 'OTP sent via SMS to your mobile number. Please verify.' });
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Verify OTP & Create Account (Step 2) - Signup Verify
// @route   POST /api/auth/signup-verify
// @access  Public
const signupVerify = async (req, res, next) => {
  try {
    const body = req.body || {};
    const nested = body.data || body.payload || {};

    const identifier = (
      body.identifier ??
      body.phoneNumber ??
      body.phone ??
      body.mobile ??
      body.phone_number ??
      body.contact ??
      body.email ??
      body.username ??
      body.user ??
      nested.identifier ??
      nested.phoneNumber ??
      nested.phone ??
      nested.mobile ??
      nested.email ??
      req.query.phoneNumber ??
      req.query.phone ??
      req.query.identifier ??
      ''
    ).toString().trim();

    const otp = (
      body.otp ??
      body.code ??
      body.verificationCode ??
      body.otpCode ??
      body.pin ??
      body.token ??
      nested.otp ??
      nested.code ??
      nested.verificationCode ??
      req.query.otp ??
      req.query.code ??
      ''
    ).toString().trim();

    if (!identifier || !otp) {
      res.status(400);
      throw new Error('Please enter email/phone and OTP');
    }

    const isEmailIdentifier = isEmail(identifier);
    const phoneList = getPhoneVariants(identifier);
    const otpQuery = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: phoneList } };

    console.log(`🔑 [signupVerify] Identifier: ${identifier}, OTP: ${otp}`);

    // Demo bypass in signup
    if (isDemoAccount(identifier) && otp === DEMO_OTP) {
      let demoUser = await User.findOne(
        isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: phoneList } }
      );
      if (!demoUser) {
        demoUser = await User.create({
          name: 'Apple Reviewer',
          ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier.startsWith('+') ? identifier : '+91' + identifier.replace(/\D/g, '').slice(-10) }),
          isSubscribed: true,
          subscriptionActivatedAt: new Date()
        });
      }
      return res.status(200).json({
        _id: demoUser._id,
        name: demoUser.name,
        email: demoUser.email,
        phoneNumber: demoUser.phoneNumber,
        gender: demoUser.gender || '',
        dateOfBirth: demoUser.dateOfBirth || '',
        dob: demoUser.dateOfBirth || '',
        accepted_eula: Boolean(demoUser.accepted_eula),
        eula_accepted_at: demoUser.eula_accepted_at || null,
        profilePicture: demoUser.profilePicture || '',
        isSubscribed: true,
        subscriptionDaysLeft: 365,
        stepGoal: demoUser.stepGoal || 10000,
        todaySteps: 5420,
        token: generateToken(demoUser._id),
        message: 'Signup successful!',
        app_version_info: null
      });
    }

    // 1. Try finding exact matching OTP record
    let otpRecord = await OTP.findOne({
      ...otpQuery,
      otp: otp
    }).sort({ createdAt: -1 });

    // 2. Fallback regex on last 10 digits
    if (!otpRecord && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        otpRecord = await OTP.findOne({
          phoneNumber: new RegExp(digits.slice(-10) + '$'),
          otp: otp
        }).sort({ createdAt: -1 });
      }
    }

    if (!otpRecord) {
      // Check if ANY OTP exists for this phone/email (wrong code entered)
      const anyOtp = await OTP.findOne(otpQuery) || (!isEmailIdentifier && identifier.replace(/\D/g, '').length >= 10 ? await OTP.findOne({ phoneNumber: new RegExp(identifier.replace(/\D/g, '').slice(-10) + '$') }) : null);
      if (anyOtp) {
        res.status(400);
        throw new Error('Invalid OTP. Please check the code entered.');
      }

      // Check if user already exists (duplicate tap / fallback)
      let existingUser = await User.findOne(
        isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: phoneList } }
      );
      if (!existingUser && !isEmailIdentifier) {
        const digits = identifier.replace(/\D/g, '');
        if (digits.length >= 10) {
          existingUser = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
        }
      }

      if (existingUser) {
        await User.updateOne({ _id: existingUser._id }, { $set: { updatedAt: new Date() } });
        const subStatus = await existingUser.checkSubscriptionValidity();
        return res.status(200).json({
          _id: existingUser._id,
          name: existingUser.name,
          email: existingUser.email,
          phoneNumber: existingUser.phoneNumber,
          gender: existingUser.gender || '',
          dateOfBirth: existingUser.dateOfBirth || '',
          dob: existingUser.dateOfBirth || '',
          accepted_eula: Boolean(existingUser.accepted_eula),
          eula_accepted_at: existingUser.eula_accepted_at || null,
          profilePicture: existingUser.profilePicture,
          isSubscribed: subStatus.isSubscribed,
          subscriptionDaysLeft: subStatus.daysLeft,
          stepGoal: existingUser.stepGoal || 10000,
          todaySteps: existingUser.todaySteps || 0,
          token: generateToken(existingUser._id),
          message: 'Login successful!',
        });
      }

      res.status(400);
      throw new Error('OTP expired or not found. Please request again.');
    }

    const userQuery = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: phoneList } };

    // Check if user already exists -> Log them in smoothly!
    let userExists = await User.findOne(userQuery);
    if (!userExists && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        userExists = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
      }
    }

    if (userExists) {
      await OTP.deleteMany(otpQuery);
      await User.updateOne({ _id: userExists._id }, { $set: { updatedAt: new Date() } });
      const subStatus = await userExists.checkSubscriptionValidity();
      const addresses = await getUserAddresses(userExists._id);
      return res.status(200).json({
        _id: userExists._id,
        name: userExists.name,
        email: userExists.email,
        phoneNumber: userExists.phoneNumber,
        gender: userExists.gender || '',
        dateOfBirth: userExists.dateOfBirth || '',
        dob: userExists.dateOfBirth || '',
        accepted_eula: Boolean(userExists.accepted_eula),
        eula_accepted_at: userExists.eula_accepted_at || null,
        profilePicture: userExists.profilePicture,
        isSubscribed: subStatus.isSubscribed,
        subscriptionDaysLeft: subStatus.daysLeft,
        stepGoal: userExists.stepGoal || 10000,
        todaySteps: userExists.todaySteps || 0,
        isNewUser: false,
        addresses,
        defaultAddress: addresses[0] || null,
        token: generateToken(userExists._id),
        message: 'Login successful!',
      });
    }

    // Create user (non-essential fields like name, phoneNumber, gender, dateOfBirth are optional)
    const optionalName = (otpRecord.name ?? body.name ?? nested.name ?? '').toString().trim();
    const optionalGender = (otpRecord.gender ?? body.gender ?? nested.gender ?? '').toString().trim();
    const optionalDob = (otpRecord.dateOfBirth ?? body.dateOfBirth ?? body.dob ?? nested.dateOfBirth ?? nested.dob ?? '').toString().trim();
    const acceptedEula = Boolean(body.accepted_eula ?? nested.accepted_eula ?? false);

    const newUserObj = {
      name: optionalName,
      gender: optionalGender,
      dateOfBirth: optionalDob,
      accepted_eula: acceptedEula,
      eula_accepted_at: acceptedEula ? new Date() : null,
    };
    if (isEmailIdentifier) {
      newUserObj.email = identifier.toLowerCase();
    } else {
      newUserObj.phoneNumber = identifier.startsWith('+') ? identifier : `+91${identifier.replace(/\D/g, '').slice(-10)}`;
    }
    if (otpRecord.password) {
      newUserObj.password = otpRecord.password;
    }

    const user = await User.create(newUserObj);

    // Delete OTP records after successful registration
    await OTP.deleteMany(otpQuery);

    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phoneNumber: user.phoneNumber,
      gender: user.gender || '',
      dateOfBirth: user.dateOfBirth || '',
      dob: user.dateOfBirth || '',
      accepted_eula: Boolean(user.accepted_eula),
      eula_accepted_at: user.eula_accepted_at || null,
      profilePicture: user.profilePicture,
      stepGoal: user.stepGoal || 10000,
      todaySteps: user.todaySteps || 0,
      isNewUser: true,
      addresses: [],
      defaultAddress: null,
      token: generateToken(user._id),
      message: 'Account created successfully!',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Login user (Step 1) - Send OTP to email or phone
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res, next) => {
  try {
    const body = req.body || {};
    const nested = body.data || body.payload || {};

    const identifier = (
      body.identifier ??
      body.phoneNumber ??
      body.phone ??
      body.mobile ??
      body.phone_number ??
      body.contact ??
      body.email ??
      body.username ??
      body.user ??
      nested.identifier ??
      nested.phoneNumber ??
      nested.phone ??
      nested.mobile ??
      nested.email ??
      req.query.phoneNumber ??
      req.query.phone ??
      req.query.identifier ??
      ''
    ).toString().trim();

    if (!identifier) {
      res.status(400);
      throw new Error('Please enter your email or phone number');
    }

    const authType = (body.type || body.purpose || nested.type || nested.purpose || req.query.type || 'auto')
      .toString()
      .trim()
      .toLowerCase();
    const strictLogin = Boolean(body.strictLogin || nested.strictLogin || authType === 'strict_login');

    const isEmailIdentifier = isEmail(identifier);
    const phoneList = getPhoneVariants(identifier);
    const query = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: phoneList } };

    // Check if user exists
    let user = await User.findOne(query);
    if (!user && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        user = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
      }
    }

    if (!user && strictLogin) {
      res.status(404);
      throw new Error('No account found with this ' + (isEmailIdentifier ? 'email' : 'phone number') + '. Please signup first.');
    }

    const otpPurpose = authType === 'register' ? 'register' : (authType === 'auto' || !user ? 'auto' : 'login');
    const optionalName = extractFullName(body, nested, req.query);
    const optionalGender = (body.gender ?? nested.gender ?? '').toString().trim();
    const optionalDob = (body.dateOfBirth ?? body.dob ?? nested.dateOfBirth ?? nested.dob ?? '').toString().trim();

    // Demo reviewer bypass in login
    if (isDemoAccount(identifier)) {
      await OTP.deleteMany({
        ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: phoneList } })
      });
      await OTP.create({
        otp: DEMO_OTP,
        purpose: otpPurpose,
        name: optionalName,
        gender: optionalGender,
        dateOfBirth: optionalDob,
        ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier }),
        createdAt: new Date(),
      });
      return res.status(200).json({
        message: 'Demo OTP is ' + DEMO_OTP,
        isNewUser: !user,
        type: otpPurpose,
      });
    }

    // Generate 6 digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Save new OTP (keep previous valid OTPs within 10-minute window so delayed SMS OTPs remain valid)
    await OTP.create({
      otp,
      purpose: otpPurpose,
      name: optionalName,
      gender: optionalGender,
      dateOfBirth: optionalDob,
      ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier }),
      createdAt: new Date(),
    });

    // Send login/auto OTP
    if (isEmailIdentifier) {
      if (user) {
        await sendLoginOTP(identifier, otp);
      } else {
        await sendOTPEmail(identifier, otp);
      }
      res.status(200).json({
        message: 'Login OTP sent to your email.',
        isNewUser: !user,
        type: otpPurpose,
      });
    } else {
      if (user) {
        await sendSMSLoginOTP(identifier, otp);
      } else {
        await sendSMSOTP(identifier, otp);
      }
      res.status(200).json({
        message: 'Login OTP sent via SMS to your mobile number.',
        isNewUser: !user,
        type: otpPurpose,
      });
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Verify Login OTP & return JWT token (Step 2) - Login Verify
// @route   POST /api/auth/login-verify
// @access  Public
const loginVerify = async (req, res, next) => {
  try {
    const body = req.body || {};
    const nested = body.data || body.payload || {};

    const identifier = (
      body.identifier ??
      body.phoneNumber ??
      body.phone ??
      body.mobile ??
      body.phone_number ??
      body.contact ??
      body.email ??
      body.username ??
      body.user ??
      nested.identifier ??
      nested.phoneNumber ??
      nested.phone ??
      nested.mobile ??
      nested.email ??
      req.query.phoneNumber ??
      req.query.phone ??
      req.query.identifier ??
      ''
    ).toString().trim();

    const otp = (
      body.otp ??
      body.code ??
      body.verificationCode ??
      body.otpCode ??
      body.pin ??
      body.token ??
      nested.otp ??
      nested.code ??
      nested.verificationCode ??
      req.query.otp ??
      req.query.code ??
      ''
    ).toString().trim();

    console.log(`🔑 [loginVerify] Identifier: ${identifier}, OTP: ${otp}, URL: ${req.originalUrl}`);

    if (!identifier || !otp) {
      res.status(400);
      throw new Error('Please enter email/phone and OTP');
    }

    const isEmailIdentifier = isEmail(identifier);
    const phoneList = getPhoneVariants(identifier);

    // Demo bypass in loginVerify
    if (isDemoAccount(identifier) && otp === DEMO_OTP) {
      let demoUser = await User.findOne(
        isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: phoneList } }
      );
      let isDemoNewUser = false;
      if (!demoUser) {
        isDemoNewUser = true;
        demoUser = await User.create({
          name: 'Apple Reviewer',
          ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier.startsWith('+') ? identifier : '+91' + identifier.replace(/\D/g, '').slice(-10) }),
          isSubscribed: true,
          subscriptionActivatedAt: new Date()
        });
      }
      const demoAddresses = await getUserAddresses(demoUser._id);
      return res.status(200).json({
        _id: demoUser._id,
        name: demoUser.name,
        email: demoUser.email,
        phoneNumber: demoUser.phoneNumber,
        gender: demoUser.gender || '',
        dateOfBirth: demoUser.dateOfBirth || '',
        dob: demoUser.dateOfBirth || '',
        accepted_eula: Boolean(demoUser.accepted_eula),
        eula_accepted_at: demoUser.eula_accepted_at || null,
        profilePicture: demoUser.profilePicture || '',
        isSubscribed: true,
        subscriptionDaysLeft: 365,
        stepGoal: demoUser.stepGoal || 10000,
        todaySteps: 5420,
        isNewUser: isDemoNewUser,
        addresses: demoAddresses,
        defaultAddress: demoAddresses[0] || null,
        token: generateToken(demoUser._id),
        message: 'Login successful!',
        app_version_info: null
      });
    }
    const otpQuery = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: phoneList } };

    // 1. Try finding exact matching OTP record
    let otpRecord = await OTP.findOne({
      ...otpQuery,
      otp: otp
    }).sort({ createdAt: -1 });

    // 2. Fallback regex on last 10 digits
    if (!otpRecord && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        otpRecord = await OTP.findOne({
          phoneNumber: new RegExp(digits.slice(-10) + '$'),
          otp: otp
        }).sort({ createdAt: -1 });
      }
    }

    // 3. If exact OTP record is not found:
    if (!otpRecord) {
      // Check if ANY active OTP exists for this phone/email (wrong code entered)
      const anyOtp = await OTP.findOne(otpQuery) || (!isEmailIdentifier && identifier.replace(/\D/g, '').length >= 10 ? await OTP.findOne({ phoneNumber: new RegExp(identifier.replace(/\D/g, '').slice(-10) + '$') }) : null);
      if (anyOtp) {
        res.status(400);
        throw new Error('Invalid OTP. Please check the code entered.');
      }

      // Check if user exists (duplicate tap / parallel request / retry)
      let recentUser = await User.findOne(
        isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: { $in: phoneList } }
      );
      if (!recentUser && !isEmailIdentifier) {
        const digits = identifier.replace(/\D/g, '');
        if (digits.length >= 10) {
          recentUser = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
        }
      }

      if (recentUser) {
        await User.updateOne({ _id: recentUser._id }, { $set: { updatedAt: new Date() } });
        const subStatus = await recentUser.checkSubscriptionValidity();
        const userSteps = await getUserTodaySteps(recentUser._id);
        const recentAddresses = await getUserAddresses(recentUser._id);
        return res.status(200).json({
          _id: recentUser._id,
          name: recentUser.name,
          email: recentUser.email,
          phoneNumber: recentUser.phoneNumber,
          gender: recentUser.gender || '',
          dateOfBirth: recentUser.dateOfBirth || '',
          dob: recentUser.dateOfBirth || '',
          accepted_eula: Boolean(recentUser.accepted_eula),
          eula_accepted_at: recentUser.eula_accepted_at || null,
          profilePicture: recentUser.profilePicture,
          isSubscribed: subStatus.isSubscribed,
          subscriptionDaysLeft: subStatus.daysLeft,
          stepGoal: recentUser.stepGoal || 10000,
          todaySteps: userSteps,
          isNewUser: false,
          addresses: recentAddresses,
          defaultAddress: recentAddresses[0] || null,
          token: generateToken(recentUser._id),
          message: 'Login successful!',
          app_version_info: null
        });
      }

      res.status(400);
      throw new Error('OTP expired or not found. Please request again.');
    }

    // Find the user
    const userQuery = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: phoneList } };

    let user = await User.findOne(userQuery);
    if (!user && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        user = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
      }
    }

    let isNewUser = false;
    const incomingName = extractFullName(body, nested, req.query);
    const resolvedOtpName = (otpRecord.name || '').toString().trim();
    const resolvedFullName = incomingName || resolvedOtpName;

    if (!user) {
      isNewUser = true;
      // Auto-create user if record not found (non-essential fields optional)
      user = await User.create({
        name: resolvedFullName,
        gender: (otpRecord.gender || body.gender || nested.gender || '').toString().trim(),
        dateOfBirth: (otpRecord.dateOfBirth || body.dateOfBirth || body.dob || nested.dateOfBirth || nested.dob || '').toString().trim(),
        ...(isEmailIdentifier 
          ? { email: identifier.toLowerCase() } 
          : { phoneNumber: identifier.startsWith('+') ? identifier : `+91${identifier.replace(/\D/g, '').slice(-10)}` }),
      });
    } else if ((!user.name || !user.name.trim() || user.name.trim().toLowerCase() === 'user') && resolvedFullName) {
      // Backfill profile name if existing account had no name yet
      user.name = resolvedFullName;
    }

    // Detect from user-agent if missing or incorrect
    const userAgent = req.headers['user-agent'] || '';
    let platformHeader = req.headers['x-platform'] || req.headers['platform'] || req.query.platform;
    
    if (!platformHeader || platformHeader === 'web') {
        if (/iPad|iPhone|iPod|iOS/i.test(userAgent)) platformHeader = 'ios';
        else if (/Android/i.test(userAgent)) platformHeader = 'android';
        else platformHeader = 'android'; // default to android
    }

    const platform = (platformHeader || 'android').toLowerCase();

    // Fetch AppConfig
    let appVersionInfo = null;
    const clientVersion = (req.headers['x-app-version'] || req.headers['app-version'] || req.headers['version'] || req.query.version || req.query.app_version || '').toString().trim();
    let resolvedAppVersion = clientVersion;

    if (platform === 'android' || platform === 'ios') {
      appVersionInfo = await AppConfig.findOne({ platform, is_active: true }).select('-__v -createdAt -updatedAt -_id');
      if (appVersionInfo) {
        const actualLatest = appVersionInfo.latest_version || '';
        const originalUserVersion = clientVersion || actualLatest;

        appVersionInfo = appVersionInfo.toObject();

        const isOlder = Boolean(actualLatest && compareVersions(originalUserVersion, actualLatest) < 0);

        if (!isOlder) {
          appVersionInfo = null;
        } else {
          appVersionInfo.forceUpdate = Boolean(appVersionInfo.force_update);
          appVersionInfo.latest_version = actualLatest;
        }

        resolvedAppVersion = clientVersion || actualLatest;
      }
    }

    // Update user's app version and platform
    user.platform = platform;
    user.appVersion = clientVersion || resolvedAppVersion || user.appVersion || '';
    
    const incomingFcmToken = body.fcmToken || body.fcm_token || body.deviceToken || nested.fcmToken || nested.fcm_token || nested.deviceToken || req.headers['x-fcm-token'];
    if (incomingFcmToken && typeof incomingFcmToken === 'string' && incomingFcmToken.trim() !== '') {
      user.fcmToken = incomingFcmToken.trim();
      user.fcmPlatform = platform;
      console.log(`📱 [FCM] Token saved on login for user: ${user.name} (${user._id})`);
    }
    await user.save();
    await User.updateOne({ _id: user._id }, { $set: { updatedAt: new Date() } });

    // Delete OTP record after successful verification
    await OTP.deleteMany(otpQuery);

    // Check subscription validity
    const subStatus = await user.checkSubscriptionValidity();
    const userTodaySteps = await getUserTodaySteps(user._id);
    const addresses = await getUserAddresses(user._id);

    // Return user data with JWT token → Frontend takes user to Home Screen
    res.status(200).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phoneNumber: user.phoneNumber,
      gender: user.gender || '',
      dateOfBirth: user.dateOfBirth || '',
      dob: user.dateOfBirth || '',
      accepted_eula: Boolean(user.accepted_eula),
      eula_accepted_at: user.eula_accepted_at || null,
      profilePicture: user.profilePicture,
      isSubscribed: subStatus.isSubscribed,
      subscriptionDaysLeft: subStatus.daysLeft,
      stepGoal: user.stepGoal || 10000,
      todaySteps: userTodaySteps,
      fcmToken: user.fcmToken || '',
      isNewUser,
      addresses,
      defaultAddress: addresses[0] || null,
      token: generateToken(user._id),
      message: isNewUser ? 'Account created and logged in successfully!' : 'Login successful!',
      app_version_info: appVersionInfo
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user profile data
// @route   GET /api/auth/profile
// @access  Private
const getUserProfile = async (req, res, next) => {
  try {
    // req.user was set by protect middleware
    const user = await User.findById(req.user.id);

    if (user) {
      // Detect from user-agent if missing or incorrect
      const userAgent = req.headers['user-agent'] || '';
      let platformHeader = req.headers['x-platform'] || req.headers['platform'] || req.query.platform;
      
      if (!platformHeader || platformHeader === 'web') {
          if (/iPad|iPhone|iPod|iOS/i.test(userAgent)) platformHeader = 'ios';
          else if (/Android/i.test(userAgent)) platformHeader = 'android';
          else platformHeader = 'android'; // default to android
      }

      const platform = (platformHeader || 'android').toLowerCase();

      // Fetch AppConfig
      let appVersionInfo = null;
      const clientVersion = (req.headers['x-app-version'] || req.headers['app-version'] || req.headers['version'] || req.query.version || req.query.app_version || '').toString().trim();
      let resolvedAppVersion = clientVersion;

      if (platform === 'android' || platform === 'ios') {
        appVersionInfo = await AppConfig.findOne({ platform, is_active: true }).select('-__v -createdAt -updatedAt -_id');
        if (appVersionInfo) {
          const actualLatest = appVersionInfo.latest_version || '';
          const originalUserVersion = clientVersion || actualLatest;

          appVersionInfo = appVersionInfo.toObject();

          const isOlder = Boolean(actualLatest && compareVersions(originalUserVersion, actualLatest) < 0);

          if (!isOlder) {
            // User is on latest version or newer - no popup
            appVersionInfo = null;
          } else {
            appVersionInfo.forceUpdate = Boolean(appVersionInfo.force_update);
            appVersionInfo.latest_version = actualLatest;
          }

          resolvedAppVersion = clientVersion || actualLatest;
        }
      }

      // Update user's app version and platform
      user.platform = platform;
      user.appVersion = clientVersion || resolvedAppVersion || user.appVersion || '';

      // Auto-sync FCM Token whenever app opens and fetches profile
      const incomingFcm = req.headers['x-fcm-token'] || req.headers['fcm-token'] || req.query.fcmToken || req.query.fcm_token;
      if (incomingFcm && typeof incomingFcm === 'string' && incomingFcm.trim() !== '' && incomingFcm !== user.fcmToken) {
        user.fcmToken = incomingFcm.trim();
        user.fcmPlatform = platform;
        console.log(`📱 [FCM] Token auto-synced via profile for user: ${user.name} (${user._id})`);
      }

      await user.save();

      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      res.set('Surrogate-Control', 'no-store');

      // Check subscription validity
      const subStatus = await user.checkSubscriptionValidity();
      const profileSteps = await getUserTodaySteps(user._id);

      const todayIST = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

      if (user.lastStepDate !== todayIST) {
        user.todaySteps = profileSteps;
        user.todayWater = 0;
        user.lastStepDate = todayIST;
        await user.save();
      }

      res.status(200).json({
        _id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        gender: user.gender || '',
        dateOfBirth: user.dateOfBirth || '',
        dob: user.dateOfBirth || '',
        accepted_eula: Boolean(user.accepted_eula),
        eula_accepted_at: user.eula_accepted_at || null,
        profilePicture: user.profilePicture,
        isSubscribed: subStatus.isSubscribed,
        subscriptionDaysLeft: subStatus.daysLeft,
        stepGoal: user.stepGoal || 10000,
        todaySteps: profileSteps,
        app_version_info: appVersionInfo
      });
    } else {
      res.status(404);
      throw new Error('User not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Resend OTP for both login and register (email or phone)
// @route   POST /api/auth/resend-otp
// @access  Public
const resendOTP = async (req, res, next) => {
  try {
    const body = req.body || {};
    const nested = body.data || body.payload || {};

    const identifier = (
      body.identifier ??
      body.phoneNumber ??
      body.phone ??
      body.mobile ??
      body.phone_number ??
      body.contact ??
      body.email ??
      body.username ??
      body.user ??
      nested.identifier ??
      nested.phoneNumber ??
      nested.phone ??
      nested.mobile ??
      nested.email ??
      req.query.phoneNumber ??
      req.query.phone ??
      req.query.identifier ??
      ''
    ).toString().trim();
    let rawPurpose = (body.purpose ?? body.type ?? nested.purpose ?? nested.type ?? req.query.purpose ?? req.query.type ?? 'auto')
      .toString()
      .trim()
      .toLowerCase();
    const strictLogin = Boolean(body.strictLogin || nested.strictLogin || rawPurpose === 'strict_login');

    if (!identifier) {
      res.status(400);
      throw new Error('Please enter email or phone number');
    }

    const allowedPurposes = ['register', 'login', 'auto'];
    let purpose = allowedPurposes.includes(rawPurpose) ? rawPurpose : 'auto';

    const isEmailIdentifier = isEmail(identifier);

    // Check if user exists
    const userQuery = isEmailIdentifier 
      ? { email: identifier.toLowerCase() } 
      : { phoneNumber: { $in: getPhoneVariants(identifier) } };
    let user = await User.findOne(userQuery);
    if (!user && !isEmailIdentifier) {
      const digits = identifier.replace(/\D/g, '');
      if (digits.length >= 10) {
        user = await User.findOne({ phoneNumber: new RegExp(digits.slice(-10) + '$') });
      }
    }

    if (!user && strictLogin) {
      res.status(404);
      throw new Error('No account found with this ' + (isEmailIdentifier ? 'email' : 'phone number') + '. Please signup first.');
    }

    if (!user && purpose === 'login') {
      purpose = 'auto';
    }

    // Generate new 6 digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const optionalName = extractFullName(body, nested, req.query);

    // Save new OTP (keep previous OTPs in 10-minute window so delayed SMS OTPs remain valid)
    await OTP.create({
      otp,
      purpose,
      ...(optionalName ? { name: optionalName } : {}),
      ...(isEmailIdentifier ? { email: identifier.toLowerCase() } : { phoneNumber: identifier }),
      createdAt: new Date(),
    });

    // Send correct message based on identifier and whether user exists
    if (isEmailIdentifier) {
      if (user && purpose !== 'register') {
        await sendLoginOTP(identifier, otp);
      } else {
        await sendOTPEmail(identifier, otp);
      }
      res.status(200).json({ message: 'OTP resent successfully to your email.', isNewUser: !user });
    } else {
      if (user && purpose !== 'register') {
        await sendSMSLoginOTP(identifier, otp);
      } else {
        await sendSMSOTP(identifier, otp);
      }
      res.status(200).json({ message: 'OTP resent successfully to your mobile number.', isNewUser: !user });
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile data
// @route   PUT /api/auth/profile
// @access  Private
const updateUserProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);

    if (user) {
      // Non-essential fields (name/fullName, phoneNumber, gender, dateOfBirth/dob) are optional
      if (req.body.fullName !== undefined || req.body.full_name !== undefined || req.body.name !== undefined) {
        user.name = (req.body.fullName ?? req.body.full_name ?? req.body.name ?? '').toString().trim();
      }
      if (req.body.gender !== undefined) {
        user.gender = (req.body.gender ?? '').toString().trim();
      }
      if (req.body.dateOfBirth !== undefined || req.body.dob !== undefined) {
        const dobVal = req.body.dateOfBirth !== undefined ? req.body.dateOfBirth : req.body.dob;
        user.dateOfBirth = (dobVal ?? '').toString().trim();
      }

      const hasEmailInReq = req.body.email !== undefined;
      const hasPhoneInReq = req.body.phoneNumber !== undefined;

      const trimmedEmail = hasEmailInReq ? (req.body.email ?? '').toString().trim() : undefined;
      const trimmedPhone = hasPhoneInReq ? (req.body.phoneNumber ?? '').toString().trim() : undefined;

      // Calculate future email and phone values
      const nextEmail = hasEmailInReq ? (trimmedEmail || undefined) : (user.email || undefined);
      const nextPhone = hasPhoneInReq ? (trimmedPhone || undefined) : (user.phoneNumber || undefined);

      // Ensure user keeps at least one login identifier only if explicitly clearing contact fields
      if ((hasEmailInReq || hasPhoneInReq) && !nextEmail && !nextPhone) {
        res.status(400);
        throw new Error('At least one contact method (email or phone number) is required.');
      }

      // Handle email update or removal
      if (hasEmailInReq) {
        if (!trimmedEmail) {
          // Remove email from user profile & database
          user.email = undefined;
        } else {
          const emailToUpdate = trimmedEmail.toLowerCase();
          if (!isEmail(emailToUpdate)) {
            res.status(400);
            throw new Error('Please provide a valid email address');
          }
          const existingEmailUser = await User.findOne({
            email: emailToUpdate,
            _id: { $ne: user._id },
          });
          if (existingEmailUser) {
            res.status(400);
            throw new Error('This email is already in use by another account');
          }
          user.email = emailToUpdate;
        }
      }

      // Handle phone number update or removal
      if (hasPhoneInReq) {
        if (!trimmedPhone) {
          // Remove phone number from user profile & database
          user.phoneNumber = undefined;
        } else {
          const existingPhoneUser = await User.findOne({
            phoneNumber: { $in: getPhoneVariants(trimmedPhone) },
            _id: { $ne: user._id },
          });
          if (existingPhoneUser) {
            res.status(400);
            throw new Error('This phone number is already in use by another account');
          }
          user.phoneNumber = trimmedPhone;
        }
      }

      // Allow updating profile picture in the same API
      if (req.file) {
        const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
        user.profilePicture = `${baseUrl}/uploads/${req.file.filename}`;
      } else if (req.body.profilePicture !== undefined && req.body.profilePicture.trim() !== '') {
        // Parse base64 if sent from web
        if (req.body.profilePicture.startsWith('data:image')) {
          user.profilePicture = saveBase64Image(req.body.profilePicture, req);
        } else {
          // Only update if it's a valid string, prevent erasing with empty string
          user.profilePicture = req.body.profilePicture;
        }
      }

      // Update FCM Token if passed during profile update
      const updateFcmToken = req.body.fcmToken || req.body.fcm_token || req.body.deviceToken;
      if (updateFcmToken && typeof updateFcmToken === 'string' && updateFcmToken.trim() !== '') {
        user.fcmToken = updateFcmToken.trim();
        if (req.body.platform || req.body.fcmPlatform) {
          user.fcmPlatform = (req.body.platform || req.body.fcmPlatform).toLowerCase();
        }
      }

      const updatedUser = await user.save();

      // Create temporary in-app notification (auto-expires in 2 hours, clears previous profile alerts)
      await Notification.deleteMany({
        user: updatedUser._id,
        title: { $in: ['Profile Updated', 'Profile Picture Updated', 'Profile Picture Removed'] }
      });
      await Notification.create({
        user: updatedUser._id,
        title: 'Profile Updated',
        message: 'Your profile details were updated successfully.',
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000), // Auto-removes after 2 hours
      });

      // Emit socket event for auto-refresh
      const io = req.app.get('io');
      if (io) {
        io.emit('profileUpdated', {
          userId: updatedUser._id,
          profilePicture: updatedUser.profilePicture || '',
          name: updatedUser.name,
          email: updatedUser.email || '',
          phoneNumber: updatedUser.phoneNumber || '',
        });
      }

      res.json({
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email || '',
        phoneNumber: updatedUser.phoneNumber || '',
        gender: updatedUser.gender || '',
        dateOfBirth: updatedUser.dateOfBirth || '',
        dob: updatedUser.dateOfBirth || '',
        accepted_eula: Boolean(updatedUser.accepted_eula),
        eula_accepted_at: updatedUser.eula_accepted_at || null,
        profilePicture: updatedUser.profilePicture || '',
        isSubscribed: updatedUser.isSubscribed,
      });

    } else {
      res.status(404);
      throw new Error('User not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile picture
// @route   PUT /api/auth/profile-picture
// @access  Private
const updateProfilePicture = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);

    if (user) {
      if (req.file) {
        // Construct the full URL path to access the image
        const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
        user.profilePicture = `${baseUrl}/uploads/${req.file.filename}`;
      } else if (req.body.profilePicture !== undefined) {
        if (req.body.profilePicture.startsWith('data:image')) {
          user.profilePicture = saveBase64Image(req.body.profilePicture, req);
        } else {
          // Fallback if they pass a URL string instead
          user.profilePicture = req.body.profilePicture;
        }
      }

      const updatedUser = await user.save();

      // Create temporary in-app notification (auto-expires in 2 hours, clears previous profile alerts)
      await Notification.deleteMany({
        user: updatedUser._id,
        title: { $in: ['Profile Updated', 'Profile Picture Updated', 'Profile Picture Removed'] }
      });
      await Notification.create({
        user: updatedUser._id,
        title: 'Profile Picture Updated',
        message: 'Your profile picture was updated successfully.',
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000), // Auto-removes after 2 hours
      });

      // Emit socket event for auto-refresh
      const io = req.app.get('io');
      if (io) {
        io.emit('profileUpdated', {
          userId: updatedUser._id,
          profilePicture: updatedUser.profilePicture,
          name: updatedUser.name
        });
      }

      res.json({
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        phoneNumber: updatedUser.phoneNumber,
        profilePicture: updatedUser.profilePicture,
        isSubscribed: updatedUser.isSubscribed,
      });
    } else {
      res.status(404);
      throw new Error('User not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Remove user profile picture
// @route   DELETE /api/auth/remove-profile-picture
// @access  Private
const removeProfilePicture = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);

    if (user) {
      user.profilePicture = '';
      const updatedUser = await user.save();

      // Create temporary in-app notification (auto-expires in 2 hours, clears previous profile alerts)
      await Notification.deleteMany({
        user: updatedUser._id,
        title: { $in: ['Profile Updated', 'Profile Picture Updated', 'Profile Picture Removed'] }
      });
      await Notification.create({
        user: updatedUser._id,
        title: 'Profile Picture Removed',
        message: 'Your profile picture was removed successfully.',
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000), // Auto-removes after 2 hours
      });

      // Emit socket event for auto-refresh
      const io = req.app.get('io');
      if (io) {
        io.emit('profileUpdated', {
          userId: updatedUser._id,
          profilePicture: updatedUser.profilePicture,
          name: updatedUser.name
        });
      }

      res.json({
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        phoneNumber: updatedUser.phoneNumber,
        profilePicture: updatedUser.profilePicture,
        message: 'Profile picture removed successfully'
      });
    } else {
      res.status(404);
      throw new Error('User not found');
    }
  } catch (error) {
    next(error);
  }
};

export { registerUser, signupVerify, loginUser, loginVerify, getUserProfile, updateUserProfile, updateProfilePicture, removeProfilePicture, resendOTP };


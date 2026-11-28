import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';

const sendTokenCookie = (res, user) => {
  const isProd = process.env.NODE_ENV === 'production';
  const token = jwt.sign(
    { id: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('token', token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
};

export const register = async (req, res) => {
  const { full_name, email, password } = req.body || {};

  if (!full_name || !email || !password) {
    return res.status(400).json({ message: 'All fields are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const allowedDomain = process.env.ALLOWED_EMAIL_DOMAIN?.trim().toLowerCase();

  if (allowedDomain && !normalizedEmail.endsWith(allowedDomain)) {
    return res.status(400).json({
      message: `Registration requires a valid campus email ending in ${allowedDomain}`,
    });
  }

  if (password.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters.' });
  }

  try {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, full_name, email, phone, avatar_url, notification_prefs, role, created_at`,
      [full_name.trim(), normalizedEmail, passwordHash]
    );

    const user = result.rows[0];
    sendTokenCookie(res, user);

    res.status(201).json({ user });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ message: 'Server error during registration.' });
  }
};

export const login = async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required.' });
  }

  try {
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);

    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    sendTokenCookie(res, user);

    res.json({
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        avatar_url: user.avatar_url,
        notification_prefs: user.notification_prefs,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Server error during login.' });
  }
};

export const logout = (req, res) => {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie('token', {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
  });
  res.json({ message: 'Logged out successfully.' });
};

export const getMe = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, full_name, email, phone, avatar_url, notification_prefs, role FROM users WHERE id = $1',
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User not found.' });
    }

    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('Get me error:', err);
    res.status(500).json({ message: 'Failed to fetch user profile.' });
  }
};

export const updateProfile = async (req, res) => {
  const { full_name, email, phone, notification_prefs } = req.body || {};
  const avatarUrl = req.file ? req.file.path : undefined;

  try {
    const currentRes = await pool.query(
      'SELECT id, full_name, email, phone, avatar_url, notification_prefs, role FROM users WHERE id = $1',
      [req.user.id]
    );

    if (currentRes.rows.length === 0) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const current = currentRes.rows[0];
    const nextName = full_name !== undefined ? full_name.trim() : current.full_name;
    const nextEmail = email !== undefined ? email.trim().toLowerCase() : current.email;
    const nextPhone = phone !== undefined ? phone.trim() || null : current.phone;
    const nextAvatar = avatarUrl !== undefined ? avatarUrl : current.avatar_url;

    if (!nextName) {
      return res.status(400).json({ message: 'Full name is required.' });
    }
    if (!nextEmail) {
      return res.status(400).json({ message: 'Email address is required.' });
    }

    if (nextEmail !== current.email) {
      const emailCheck = await pool.query(
        'SELECT id FROM users WHERE email = $1 AND id != $2',
        [nextEmail, req.user.id]
      );
      if (emailCheck.rows.length > 0) {
        return res.status(400).json({ message: 'That email address is already in use.' });
      }
    }

    let nextPrefs = current.notification_prefs;
    if (notification_prefs !== undefined) {
      nextPrefs =
        typeof notification_prefs === 'string'
          ? JSON.parse(notification_prefs)
          : notification_prefs;
    }

    const updated = await pool.query(
      `UPDATE users
       SET full_name = $1,
           email = $2,
           phone = $3,
           avatar_url = $4,
           notification_prefs = $5
       WHERE id = $6
       RETURNING id, full_name, email, phone, avatar_url, notification_prefs, role`,
      [nextName, nextEmail, nextPhone, nextAvatar, nextPrefs, req.user.id]
    );

    res.json({ user: updated.rows[0] });
  } catch (err) {
    console.error('Update profile error:', err);
    res.status(500).json({ message: 'Failed to update profile settings.' });
  }
};

export const changePassword = async (req, res) => {
  const { current_password, new_password } = req.body || {};

  if (!current_password || !new_password) {
    return res.status(400).json({ message: 'Please fill in both current and new passwords.' });
  }

  if (new_password.length < 6) {
    return res.status(400).json({ message: 'New password must be at least 6 characters.' });
  }

  try {
    const userRes = await pool.query(
      'SELECT id, password_hash FROM users WHERE id = $1',
      [req.user.id]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const isMatch = await bcrypt.compare(current_password, userRes.rows[0].password_hash);
    if (!isMatch) {
      return res.status(400).json({ message: 'Current password is incorrect.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(new_password, salt);

    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      hashed,
      req.user.id,
    ]);

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ message: 'Failed to update password.' });
  }
};

export const resetPassword = async (req, res) => {
  const { email, full_name, new_password } = req.body || {};

  if (!email || !full_name || !new_password) {
    return res.status(400).json({
      message: 'Please enter your email, full name, and new password.',
    });
  }

  if (new_password.length < 6) {
    return res.status(400).json({
      message: 'New password must be at least 6 characters.',
    });
  }

  try {
    const normalizedEmail = email.trim().toLowerCase();
    const userRes = await pool.query(
      'SELECT id, full_name, email FROM users WHERE email = $1',
      [normalizedEmail]
    );

    const user = userRes.rows[0];
    if (
      !user ||
      user.full_name.trim().toLowerCase() !== full_name.trim().toLowerCase()
    ) {
      return res.status(400).json({
        message: 'Email address and full name do not match any account.',
      });
    }

    const passwordHash = await bcrypt.hash(new_password, 12);

    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      passwordHash,
      user.id,
    ]);

    res.json({
      message: 'Password reset successfully. You can now sign in.',
    });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ message: 'Failed to reset password.' });
  }
};
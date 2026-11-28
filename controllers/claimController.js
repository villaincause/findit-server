import { pool } from '../config/db.js';
import { io } from '../index.js';

export const createClaim = async (req, res) => {
  const { item_id, private_proof } = req.body || {};

  if (!item_id || !private_proof || !private_proof.trim()) {
    return res.status(400).json({ message: 'Please provide proof of ownership.' });
  }

  const proofImageUrl = req.file ? req.file.path : null;

  try {
    const itemRes = await pool.query(
      'SELECT id, reporter_id, type, title, status FROM items WHERE id = $1',
      [item_id]
    );

    if (itemRes.rows.length === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }

    const item = itemRes.rows[0];

    if (item.reporter_id === req.user.id) {
      return res.status(400).json({ message: 'You cannot submit a claim on your own item.' });
    }

    if (item.status === 'claimed' || item.status === 'returned') {
      return res.status(400).json({ message: 'This item has already been claimed.' });
    }

    const existingRes = await pool.query(
      'SELECT id, status FROM claims WHERE item_id = $1 AND claimant_id = $2',
      [item_id, req.user.id]
    );

    if (existingRes.rows.length > 0 && ['pending', 'approved'].includes(existingRes.rows[0].status)) {
      return res.status(400).json({ message: 'You already have an active claim for this item.' });
    }

    // Upsert handles both first-time claims and re-submissions after a 'rejected' claim
    const claimRes = await pool.query(
      `INSERT INTO claims (item_id, claimant_id, private_proof, proof_image_url, status, reviewer_notes)
       VALUES ($1, $2, $3, $4, 'pending', NULL)
       ON CONFLICT (item_id, claimant_id)
       DO UPDATE SET
         private_proof = EXCLUDED.private_proof,
         proof_image_url = COALESCE(EXCLUDED.proof_image_url, claims.proof_image_url),
         status = 'pending',
         reviewer_notes = NULL,
         created_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [item_id, req.user.id, private_proof.trim(), proofImageUrl]
    );

    const notifMessage = `${req.user.full_name} submitted a verification claim for "${item.title}".`;
    const notifRes = await pool.query(
      `INSERT INTO notifications (user_id, message, link)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [item.reporter_id, notifMessage, '/dashboard']
    );

    io.emit('notification:new', {
      userId: item.reporter_id,
      notification: notifRes.rows[0],
    });

    res.status(201).json({ claim: claimRes.rows[0] });
  } catch (err) {
    console.error('Create claim error:', err);
    res.status(500).json({ message: 'Failed to submit verification claim.' });
  }
};

export const getMyClaims = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        c.id,
        c.item_id,
        c.private_proof,
        c.proof_image_url,
        c.status,
        c.reviewer_notes,
        c.created_at,
        i.title AS item_title,
        i.type AS item_type,
        i.campus_location,
        i.image_url,
        u.full_name AS reporter_name
      FROM claims c
      JOIN items i ON c.item_id = i.id
      JOIN users u ON i.reporter_id = u.id
      WHERE c.claimant_id = $1
      ORDER BY c.created_at DESC`,
      [req.user.id]
    );

    res.json({ claims: result.rows });
  } catch (err) {
    console.error('Get my claims error:', err);
    res.status(500).json({ message: 'Failed to fetch your claims.' });
  }
};

export const getReceivedClaims = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        c.id,
        c.item_id,
        c.private_proof,
        c.proof_image_url,
        c.status,
        c.reviewer_notes,
        c.created_at,
        i.title AS item_title,
        i.verification_question,
        u.full_name AS claimant_name,
        u.email AS claimant_email
      FROM claims c
      JOIN items i ON c.item_id = i.id
      JOIN users u ON c.claimant_id = u.id
      WHERE i.reporter_id = $1
      ORDER BY c.created_at DESC`,
      [req.user.id]
    );

    res.json({ claims: result.rows });
  } catch (err) {
    console.error('Get received claims error:', err);
    res.status(500).json({ message: 'Failed to fetch incoming claims.' });
  }
};

export const updateClaimStatus = async (req, res) => {
  const { status, reviewer_notes } = req.body || {};

  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ message: 'Status must be approved or rejected.' });
  }

  try {
    const claimRes = await pool.query(
      `SELECT c.id, c.item_id, c.claimant_id, i.reporter_id, i.title
       FROM claims c
       JOIN items i ON c.item_id = i.id
       WHERE c.id = $1`,
      [req.params.id]
    );

    if (claimRes.rows.length === 0) {
      return res.status(404).json({ message: 'Claim not found.' });
    }

    const claim = claimRes.rows[0];

    if (claim.reporter_id !== req.user.id) {
      return res.status(403).json({ message: 'Only the item finder can review this claim.' });
    }

    const updatedClaim = await pool.query(
      `UPDATE claims
       SET status = $1, reviewer_notes = $2
       WHERE id = $3
       RETURNING *`,
      [status, reviewer_notes?.trim() || null, claim.id]
    );

    if (status === 'approved') {
      await pool.query("UPDATE items SET status = 'claimed' WHERE id = $1", [claim.item_id]);
      await pool.query(
        "UPDATE claims SET status = 'rejected' WHERE item_id = $1 AND id != $2 AND status = 'pending'",
        [claim.item_id, claim.id]
      );
    }

    const notifMessage =
      status === 'approved'
        ? `Your claim for "${claim.title}" was approved! View finder contact info now.`
        : `Your claim for "${claim.title}" was declined by the finder.`;

    const notifRes = await pool.query(
      `INSERT INTO notifications (user_id, message, link)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [claim.claimant_id, notifMessage, `/items/${claim.item_id}`]
    );

    io.emit('notification:new', {
      userId: claim.claimant_id,
      notification: notifRes.rows[0],
    });

    res.json({ claim: updatedClaim.rows[0] });
  } catch (err) {
    console.error('Update claim status error:', err);
    res.status(500).json({ message: 'Failed to update claim status.' });
  }
};
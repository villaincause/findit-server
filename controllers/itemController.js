import { pool } from '../config/db.js';

export const createItem = async (req, res) => {
  const {
    type,
    title,
    category,
    campus_location,
    date_occurred,
    description,
    contact_info,
    contact_phone,
    verification_question,
  } = req.body;

  if (!type || !title || !category || !campus_location || !date_occurred || !description || !contact_info) {
    return res.status(400).json({ message: 'Please fill in all required fields.' });
  }

  if (!['lost', 'found'].includes(type)) {
    return res.status(400).json({ message: 'Item type must be either lost or found.' });
  }

  const imageUrl = req.file ? req.file.path : null;
  const cleanPhone = contact_phone?.trim() || null;

  try {
    const result = await pool.query(
      `INSERT INTO items (
        reporter_id,
        type,
        title,
        category,
        campus_location,
        date_occurred,
        description,
        contact_info,
        contact_phone,
        verification_question,
        image_url,
        status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [
        req.user.id,
        type,
        title.trim(),
        category.trim(),
        campus_location.trim(),
        date_occurred,
        description.trim(),
        contact_info.trim(),
        cleanPhone,
        verification_question?.trim() || null,
        imageUrl,
        'active',
      ]
    );

    if (cleanPhone) {
      await pool.query(
        `UPDATE users
         SET phone = COALESCE(NULLIF(TRIM(phone), ''), $1)
         WHERE id = $2`,
        [cleanPhone, req.user.id]
      );
    }

    res.status(201).json({ item: result.rows[0] });
  } catch (err) {
    console.error('Create item error:', err);
    res.status(500).json({ message: 'Failed to submit item report.' });
  }
};

export const getItems = async (req, res) => {
  const { type, category, location, date, search } = req.query;

  const conditions = [];
  const values = [];

  if (type && ['lost', 'found'].includes(type)) {
    values.push(type);
    conditions.push(`i.type = $${values.length}`);
  }

  if (category && category !== 'All Items') {
    const rawCategories = category
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    const categoryGroups = [
      ['Bags', 'Bags & Backpacks'],
      ['Accessories', 'Clothing & Accessories'],
      ['IDs & Keys', 'Wallets & IDs', 'IDs', 'ID', 'Keys', 'Key'],
      [
        'Books & Other',
        'Books & Notes',
        'Books & Stationery',
        'Books',
        'Book',
        'Other',
        'Others',
      ],
    ];

    const expandedCategories = new Set();
    for (const cat of rawCategories) {
      const lower = cat.toLowerCase();
      const matchedGroup = categoryGroups.find((group) =>
        group.some((item) => item.toLowerCase() === lower)
      );

      if (matchedGroup) {
        matchedGroup.forEach((item) => expandedCategories.add(item));
      } else {
        expandedCategories.add(cat);
      }
    }

    const categoryList = Array.from(expandedCategories);
    if (categoryList.length > 0) {
      values.push(categoryList);
      conditions.push(`i.category ILIKE ANY($${values.length}::text[])`);
    }
  }

  if (location) {
    values.push(`%${location.trim()}%`);
    conditions.push(`i.campus_location ILIKE $${values.length}`);
  }

  if (date) {
    values.push(date);
    conditions.push(`i.date_occurred = $${values.length}`);
  }

  if (search) {
    values.push(`%${search.trim()}%`);
    conditions.push(
      `(i.title ILIKE $${values.length} OR i.description ILIKE $${values.length} OR i.campus_location ILIKE $${values.length})`
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const result = await pool.query(
      `SELECT
        i.id,
        i.reporter_id,
        i.type,
        i.title,
        i.description,
        i.category,
        i.campus_location,
        TO_CHAR(i.date_occurred, 'YYYY-MM-DD') AS date_occurred,
        i.image_url,
        i.verification_question,
        i.status,
        i.created_at,
        u.full_name AS reporter_name,
        COUNT(c.id) FILTER (WHERE c.status = 'pending')::int AS pending_claims_count
      FROM items i
      JOIN users u ON i.reporter_id = u.id
      LEFT JOIN claims c ON c.item_id = i.id
      ${whereClause}
      GROUP BY i.id, u.full_name
      ORDER BY i.created_at DESC`,
      values
    );

    res.json({ items: result.rows });
  } catch (err) {
    console.error('Get items error:', err);
    res.status(500).json({ message: 'Failed to fetch items.' });
  }
};

export const getItemById = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        i.id,
        i.reporter_id,
        i.type,
        i.title,
        i.description,
        i.category,
        i.campus_location,
        TO_CHAR(i.date_occurred, 'YYYY-MM-DD') AS date_occurred,
        i.image_url,
        i.contact_info,
        i.contact_phone,
        i.verification_question,
        i.status,
        i.created_at,
        u.full_name AS reporter_name,
        u.email AS reporter_email,
        u.phone AS reporter_phone,
        COUNT(c.id) FILTER (WHERE c.status = 'pending')::int AS pending_claims_count
      FROM items i
      JOIN users u ON i.reporter_id = u.id
      LEFT JOIN claims c ON c.item_id = i.id
      WHERE i.id = $1
      GROUP BY i.id, u.full_name, u.email, u.phone`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }

    const item = result.rows[0];
    let userClaim = null;

    if (req.user) {
      const claimRes = await pool.query(
        `SELECT id, private_proof, proof_image_url, status, reviewer_notes, created_at
         FROM claims
         WHERE item_id = $1 AND claimant_id = $2
         LIMIT 1`,
        [item.id, req.user.id]
      );
      if (claimRes.rows.length > 0) {
        userClaim = claimRes.rows[0];
      }
    }

    const isOwner = Boolean(req.user && req.user.id === item.reporter_id);
    const canViewContact = Boolean(
      req.user &&
        (isOwner ||
          item.type === 'lost' ||
          !item.verification_question ||
          userClaim?.status === 'approved')
    );

    res.json({
      item: {
        id: item.id,
        reporter_id: item.reporter_id,
        type: item.type,
        title: item.title,
        description: item.description,
        category: item.category,
        campus_location: item.campus_location,
        date_occurred: item.date_occurred,
        image_url: item.image_url,
        verification_question: item.verification_question,
        status: item.status,
        created_at: item.created_at,
        reporter_name: item.reporter_name,
        pending_claims_count: item.pending_claims_count,
        can_view_contact: canViewContact,
        contact_info: canViewContact ? item.contact_info : null,
        contact_phone: canViewContact ? item.contact_phone : null,
        reporter_email: canViewContact ? item.reporter_email : null,
        reporter_phone: canViewContact ? item.reporter_phone : null,
      },
      userClaim,
    });
  } catch (err) {
    console.error('Get item by ID error:', err);
    res.status(500).json({ message: 'Failed to load item details.' });
  }
};

export const getMyItems = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        i.id,
        i.reporter_id,
        i.type,
        i.title,
        i.description,
        i.category,
        i.campus_location,
        TO_CHAR(i.date_occurred, 'YYYY-MM-DD') AS date_occurred,
        i.image_url,
        i.contact_info,
        i.verification_question,
        i.status,
        i.created_at,
        COUNT(c.id) FILTER (WHERE c.status = 'pending')::int AS pending_claims_count,
        COUNT(c.id)::int AS total_claims_count
      FROM items i
      LEFT JOIN claims c ON c.item_id = i.id
      WHERE i.reporter_id = $1
      GROUP BY i.id
      ORDER BY i.created_at DESC`,
      [req.user.id]
    );

    res.json({ items: result.rows });
  } catch (err) {
    console.error('Get my items error:', err);
    res.status(500).json({ message: 'Failed to load your reported items.' });
  }
};

export const updateItemStatus = async (req, res) => {
  const { status } = req.body || {};
  const allowedStatuses = ['active', 'claimed', 'returned', 'resolved'];

  if (!allowedStatuses.includes(status)) {
    return res.status(400).json({ message: 'Invalid item status.' });
  }

  try {
    const checkRes = await pool.query(
      'SELECT id, reporter_id FROM items WHERE id = $1',
      [req.params.id]
    );

    if (checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }

    if (checkRes.rows[0].reporter_id !== req.user.id) {
      return res.status(403).json({ message: 'You can only update your own items.' });
    }

    const updated = await pool.query(
      'UPDATE items SET status = $1 WHERE id = $2 RETURNING *',
      [status, req.params.id]
    );

    res.json({ item: updated.rows[0] });
  } catch (err) {
    console.error('Update item status error:', err);
    res.status(500).json({ message: 'Failed to update item status.' });
  }
};

export const deleteItem = async (req, res) => {
  try {
    const checkRes = await pool.query(
      'SELECT id, reporter_id FROM items WHERE id = $1',
      [req.params.id]
    );

    if (checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Item not found.' });
    }

    if (checkRes.rows[0].reporter_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to delete this item.' });
    }

    await pool.query('DELETE FROM items WHERE id = $1', [req.params.id]);
    res.json({ message: 'Item removed.' });
  } catch (err) {
    console.error('Delete item error:', err);
    res.status(500).json({ message: 'Failed to delete item.' });
  }
};
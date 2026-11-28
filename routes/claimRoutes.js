import express from 'express';
import {
  createClaim,
  getMyClaims,
  getReceivedClaims,
  updateClaimStatus,
} from '../controllers/claimController.js';
import { protect } from '../middleware/authMiddleware.js';
import { upload } from '../config/cloudinary.js';

const router = express.Router();

const handleProofUpload = (req, res, next) => {
  upload.single('proof_image')(req, res, (err) => {
    if (err) {
      console.error('Proof upload error:', err);
      return res.status(400).json({
        message: 'Proof image upload failed. Check Cloudinary settings or submit text proof only.',
      });
    }
    next();
  });
};

router.post('/', protect, handleProofUpload, createClaim);
router.get('/my', protect, getMyClaims);
router.get('/received', protect, getReceivedClaims);
router.patch('/:id/status', protect, updateClaimStatus);

export default router;
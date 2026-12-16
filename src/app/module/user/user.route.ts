import { Router } from "express";
import { userController } from "./user.controller";
import { upload } from "../../lib/multer";
import { auth } from "../../middleware/checkAuth";
import { Role } from "../../../../prisma/generated/prisma/enums";

const router = Router();

router.patch(
  "/profile-picture",
  auth(Role.ADMIN, Role.DOCTOR, Role.PATIENT, Role.SUPER_ADMIN),
  upload.single("profilePicture"),
  userController.updateProfilePicture,
);

export const UserRoutes = router;

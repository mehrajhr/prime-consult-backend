import { Router } from "express";
import { userController } from "./user.controller";

const router = Router();

router.patch("/profile-picture", userController.updateProfilePicture);

export const UserRoutes = router;
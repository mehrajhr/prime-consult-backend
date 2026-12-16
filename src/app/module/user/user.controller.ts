import type { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { userService } from "./user.service";

const updateProfilePicture = catchAsync(async (req: Request, res: Response) => {
  if (!req.file) {
    throw new Error("No file uploaded");
  }

  if (!req.user) {
    throw new Error("User not authenticated");
  }

  const { userId } = req.user;

  // Call the service to update the profile picture
  const result = await userService.updateProfilePicture(
    req.file.buffer,
    userId,
  );
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Profile picture updated successfully",
    data: result.updatedUser,
  });
});

export const userController = {
  updateProfilePicture,
};

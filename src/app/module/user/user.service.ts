import type { UploadApiResponse } from "cloudinary";
import { prisma } from "../../lib/prisma";
import { cloudinary } from "../../lib/cloudinary";

const updateProfilePicture = async (buffer: Buffer, userId: string) => {
  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { profilePictureUrl: true , profilePicturePublicId: true},
  });

  const result = await new Promise<UploadApiResponse>((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ resource_type: "image" }, (error, result) => {
        if (error) {
          reject(new Error("Failed to upload image to Cloudinary"));
        } else if (result) {
          resolve(result);
        } else {
          reject(new Error("Cloudinary returned no upload result"));
        }
      })
      .end(buffer);
  });

  const imageUrl = result?.secure_url;
  const publicId = result?.public_id;

  if (!imageUrl) {
    throw new Error("Failed to get image URL from Cloudinary");
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { profilePictureUrl: imageUrl, profilePicturePublicId: publicId },
    omit: { password: true, googleId: true, authProvider: true },
  });

  if (!updatedUser) {
    throw new Error("Failed to update user profile picture");
  }

  if (currentUser?.profilePictureUrl && currentUser.profilePicturePublicId) {
    try {
      await cloudinary.uploader.destroy(currentUser.profilePicturePublicId, {
        resource_type: "image",
      });
    } catch (error) {
      console.error(
        "Failed to delete old profile picture from Cloudinary:",
        error,
      );
    }
  }

  return {updatedUser};
};

export const userService = {
  updateProfilePicture,
};

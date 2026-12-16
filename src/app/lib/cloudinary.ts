import { v2 as Cloudinary } from "cloudinary";
import config from "../config";

Cloudinary.config({
  cloud_name: config.cloudinary_cloud_name,
  api_key: config.cloudinary_api_key,
  api_secret: config.cloudinary_api_secret,
  
});

console.log("Cloudinary config check:", {
  hasConfigKey: Boolean(config.cloudinary_api_key),
  activeKey: Boolean(Cloudinary.config().api_key),
});

export const cloudinary = Cloudinary;
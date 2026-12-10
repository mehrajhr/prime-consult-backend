import bcrypt from "bcryptjs";
import type { TokenPayload } from "google-auth-library";
import type { JwtPayload, SignOptions } from "jsonwebtoken";
import { googleClient } from "../../lib/googleAuth";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { jwtUtils } from "../../utils/jwt";
import {
  AuthProvider,
  Role,
  UserStatus,
} from "../../../../prisma/generated/prisma/enums";
import type {
  IForgotPasswordPayload,
  IGoogleLoginPayload,
  ILoginUserPayload,
  IRegisterPatientPayload,
  IRequestUser,
  IResetPasswordPayload,
  IVerifyEmailPayload,
} from "./auth.interface";
import crypto from "crypto";
import { redisClient } from "../../lib/redis";
import path from "path";
import ejs from "ejs";
import { transporter } from "../../lib/nodemailer";

const registerPatient = async (payload: IRegisterPatientPayload) => {
  const { name, password, patient: patientData } = payload;
  const email = payload.email.trim().toLowerCase();

  const isUserExists = await prisma.user.findUnique({
    where: { email },
  });

  if (isUserExists) {
    throw new Error("User with this email already exists");
  }

  const hashedPassword = await bcrypt.hash(
    password,
    Number(config.bcrypt_salt_rounds),
  );

  const otp = crypto.randomInt(100000, 1000000).toString(); // Generate a 6-digit OTP

  // Store the OTP in the database or cache with an expiration time
  await redisClient.set(`email-verification-otp:${email}`, otp, {
    expiration: {
      type: "EX",
      value: 600, // 10 minutes in seconds
    },
  });

  const registrationPayload = {
    name,
    email,
    password: hashedPassword,
    patient: patientData,
  };

  await redisClient.set(
    `registration-payload:${email}`,
    JSON.stringify(registrationPayload),
    {
      expiration: {
        type: "EX",
        value: 600, // 10 minutes in seconds
      },
    },
  );

  const templatePath = path.join(
    process.cwd(),
    "src/app/templates/email-verification.ejs",
  );

  const html = await ejs.renderFile(templatePath, {
    appName: "PrimeConsult",
    otp,
    userName: name,
    expiresIn: "10 minutes",
  });

  await transporter.sendMail({
    from: config.email_sender,
    to: email,
    subject: "Email Verification OTP",
    html,
  });

  return {
    message: "Registration successful. Please verify your email.",
  };

  /*
  const createdUser = await prisma.user.create({
    data: {
      name,
      email,
      password: hashedPassword,
      role: Role.PATIENT,
      status: UserStatus.ACTIVE,
      emailVerified: false,
      authProvider: AuthProvider.CREDENTIALS,
      patient: {
        create: { ...patientData, name, email },
      },
    },
    omit: { password: true },
    include: { patient: true },
  });

  const { patient, ...user } = createdUser;
  const jwtPayload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  return {
    user,
    patient,
    accessToken,
    refreshToken,
  };
  */
};

const verifyEmail = async (payload: IVerifyEmailPayload) => {
  const { email, otp } = payload;
  const isUserExists = await prisma.user.findUnique({
    where: { email },
  });

  if (isUserExists) {
    throw new Error("User with this email already exists");
  }

  const redisOtp = await redisClient.get(`email-verification-otp:${email}`);

  if (!redisOtp) {
    throw new Error("OTP has expired or is invalid");
  }

  if (redisOtp !== otp) {
    throw new Error("Invalid OTP");
  }

  const registrationPayloadString = await redisClient.get(
    `registration-payload:${email}`,
  );

  if (!registrationPayloadString) {
    throw new Error("Registration payload not found");
  }

  const registrationPayload: IRegisterPatientPayload = JSON.parse(
    registrationPayloadString,
  );

  const createdUser = await prisma.user.create({
    data: {
      name: registrationPayload.name,
      email: registrationPayload.email,
      password: registrationPayload.password,
      role: Role.PATIENT,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      authProvider: AuthProvider.CREDENTIALS,
      patient: {
        create: {
          ...registrationPayload.patient,
          name: registrationPayload.name,
          email: registrationPayload.email,
        },
      },
    },
    omit: { password: true },
    include: { patient: true },
  });

  await redisClient.del([
    `email-verification-otp:${email}`,
    `registration-payload:${email}`,
  ]);

  const { patient, ...user } = createdUser;
  const jwtPayload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  // welcome email for first time registration
  const templatePath = path.join(
    process.cwd(),
    "src/app/templates/welcome-email.ejs",
  );

  const html = await ejs.renderFile(templatePath, {
    appName: "PrimeConsult",
    userName: user.name,
  });

  await transporter.sendMail({
    from: config.email_sender,
    to: user.email,
    subject: "Welcome to PrimeConsult",
    html,
  });

  return {
    message: "Email verified and registration completed successfully.",
    user,
    patient,
    accessToken,
    refreshToken,
  };
}

const loginUser = async (payload: ILoginUserPayload) => {
  const { password } = payload;
  const email = payload.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    throw new Error("User not found");
  }

  if (user.status === UserStatus.BLOCKED) {
    throw new Error("User is blocked");
  }

  if (user.isDeleted || user.status === UserStatus.DELETED) {
    throw new Error("User is deleted");
  }

  if (!user.password) {
    throw new Error("Invalid credentials");
  }

  const isPasswordMatched = await bcrypt.compare(password, user.password);

  if (!isPasswordMatched) {
    throw new Error("Invalid credentials");
  }

  const jwtPayload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  return {
    accessToken,
    refreshToken,
  };
};

const getMe = async (user: IRequestUser) => {
  const isUserExists = await prisma.user.findUnique({
    where: {
      id: user.userId,
    },
    include: {
      patient: true,
    },
    omit: {
      password: true,
    },
  });

  if (!isUserExists) {
    throw new Error("User not found");
  }

  return isUserExists;
};

const refreshToken = async (token: string) => {
  const verifiedRefreshToken = jwtUtils.verifyToken(
    token,
    config.jwt_refresh_secret,
  );

  if (!verifiedRefreshToken.success || !verifiedRefreshToken.data) {
    throw new Error(
      config.node_env === "development"
        ? verifiedRefreshToken.error
        : "Invalid refresh token",
    );
  }

  const data = verifiedRefreshToken.data as JwtPayload;

  const user = await prisma.user.findUnique({
    where: { id: data.userId },
  });

  if (!user || user.isDeleted || user.status !== UserStatus.ACTIVE) {
    throw new Error("User is inactive or not found");
  }

  const jwtPayload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  return {
    accessToken,
    refreshToken,
  };
};

const googleLogin = async (payload: IGoogleLoginPayload) => {
  let googleIdTokenPayload: TokenPayload | null | undefined = null;

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: payload.idToken,
      audience: config.google_client_id,
    });
    googleIdTokenPayload = ticket.getPayload();
  } catch (error) {
    throw new Error("Invalid Google ID token");
  }

  if (!googleIdTokenPayload?.email) {
    throw new Error("Google ID token payload is missing or invalid");
  }

  const email = googleIdTokenPayload.email.trim().toLowerCase();
  const name = googleIdTokenPayload.name || "Google User";

  const ifPatientExistWithGoogleAuth = await prisma.user.findUnique({
    where: {
      email: email,
      role: Role.PATIENT,
      googleId: googleIdTokenPayload.sub,
    },
  });

  let user = ifPatientExistWithGoogleAuth;

  if (!ifPatientExistWithGoogleAuth) {
    const ifPatientExistWithCredentials = await prisma.user.findUnique({
      where: {
        email: email,
        role: Role.PATIENT,
        authProvider: AuthProvider.CREDENTIALS,
      },
    });

    if (ifPatientExistWithCredentials) {
      if (!ifPatientExistWithCredentials.emailVerified) {
        throw new Error("Email Not Verified");
      }

      if (ifPatientExistWithCredentials.status === UserStatus.BLOCKED) {
        throw new Error("User Is Blocked");
      }

      if (
        ifPatientExistWithCredentials.isDeleted ||
        ifPatientExistWithCredentials.status === UserStatus.DELETED
      ) {
        throw new Error("User Is Deleted");
      }

      user = await prisma.user.update({
        where: {
          id: ifPatientExistWithCredentials.id,
        },

        data: {
          googleId: googleIdTokenPayload.sub,
        },
        include: {
          patient: true,
        },
      });
    } else {
      // Google Register
      user = await prisma.user.create({
        data: {
          name: name,
          email: email,
          role: Role.PATIENT,
          googleId: googleIdTokenPayload.sub,
          authProvider: AuthProvider.GOOGLE,
          emailVerified: true,
          patient: {
            create: {
              name: name,
              email: email,
            },
          },
        },
      });
    }
  }

  if (!user) {
    throw new Error("User Not Found");
  }

  if (user.status === UserStatus.BLOCKED) {
    throw new Error("User Is Blocked");
  }

  if (user.isDeleted || user.status === UserStatus.DELETED) {
    throw new Error("User Is Deleted");
  }

  const jwtPayload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  return {
    user,
    accessToken,
    refreshToken,
  };
};

const forgotPassword = async (payload: IForgotPasswordPayload) => {
  const { email } = payload;
  const isUserExists = await prisma.user.findUnique({
    where: { email },
  });

  if (!isUserExists) {
    throw new Error("User not found");
  }

  if (isUserExists.status === UserStatus.BLOCKED) {
    throw new Error("User is blocked");
  }

  if (isUserExists.isDeleted === true) {
    throw new Error("User is deleted");
  }

  if (isUserExists.authProvider !== AuthProvider.CREDENTIALS) {
    throw new Error("User is not registered with credentials");
  }

  if (!isUserExists.emailVerified) {
    throw new Error("User email is not verified");
  }

  // Generate OTP and send email logic here

  const otp = crypto.randomInt(100000, 1000000).toString(); // Generate a 6-digit OTP

  // Store the OTP in the database or cache with an expiration time
  await redisClient.set(`forgot-password-otp:${email}`, otp, {
    expiration: {
      type: "EX",
      value: 600, // 10 minutes in seconds
    },
  });

  const templatePath = path.join(
    process.cwd(),
    "src/app/templates/forgot-password.ejs",
  );
  const html = await ejs.renderFile(templatePath, {
    appName: "PrimeConsult",
    otp,
    userName: isUserExists.name,
    expiresIn: "10 minutes",
  });

  await transporter.sendMail({
    from: config.email_sender,
    to: email,
    subject: "Password Reset OTP",
    html,
  });
};

const resetPassword = async (payload: IResetPasswordPayload) => {
  const { email, otp, password } = payload;
  const isUserExists = await prisma.user.findUnique({
    where: { email },
  });

  if (!isUserExists) {
    throw new Error("User not found");
  }

  if (isUserExists.status === UserStatus.BLOCKED) {
    throw new Error("User is blocked");
  }

  if (isUserExists.isDeleted === true) {
    throw new Error("User is deleted");
  }

  if (isUserExists.authProvider !== AuthProvider.CREDENTIALS) {
    throw new Error("User is not registered with credentials");
  }

  if (!isUserExists.emailVerified) {
    throw new Error("User email is not verified");
  }

  const redisOtp = await redisClient.get(`forgot-password-otp:${email}`);

  if (!redisOtp) {
    throw new Error("OTP has expired or is invalid");
  }

  if (redisOtp !== otp) {
    throw new Error("Invalid OTP");
  }

  const hashedPassword = await bcrypt.hash(
    password,
    Number(config.bcrypt_salt_rounds),
  );

  await prisma.user.update({
    where: { email },
    data: { password: hashedPassword },
  });

  await redisClient.del([`forgot-password-otp:${email}`]);

  const templatePath = path.join(
    process.cwd(),
    "src/app/templates/reset-password-success.ejs",
  );
  const html = await ejs.renderFile(templatePath, {
    appName: "PrimeConsult",
    userName: isUserExists.name,
    changedAt: new Date().toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }),
  });

  await transporter.sendMail({
    from: config.email_sender,
    to: isUserExists.email,
    subject: "Password Reset Successful",
    html,
  });
};

export const AuthService = {
  registerPatient,
  loginUser,
  getMe,
  refreshToken,
  googleLogin,
  forgotPassword,
  resetPassword,
  verifyEmail,
};

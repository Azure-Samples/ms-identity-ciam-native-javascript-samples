"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
    AttributesRequiredStateV2,
    AuthFlowStateBase,
    AuthMethodRegistrationRequiredStateV2,
    AuthMethodSelectionRequiredStateV2,
    AuthMethodVerificationRequiredStateV2,
    CodeRequiredStateV2,
    CompletedStateV2,
    ExistingAccountCodeRequiredStateV2,
    ExistingAccountPasswordRequiredStateV2,
    MFAVerificationRequiredStateV2,
    PasswordRequiredStateV2,
    SignInContinuationStateV2,
} from "@azure/msal-browser/custom-auth";
import type {
    CustomAuthAccountData,
    UserAccountAttributes,
} from "@azure/msal-browser/custom-auth";
import { DynamicAttributesForm } from "../components/forms/DynamicAttributesForm";
import type { AttributeField } from "../components/forms/DynamicAttributesForm";
import { AuthStepLayout } from "../components/AuthStepLayout";
import type { AuthFlowProps, InitialCredentials } from "../types";
import { PasswordForm } from "../components/forms/PasswordForm";
import { CodeForm } from "../components/forms/CodeForm";
import { V2AuthMethodFlow } from "./V2AuthMethodFlow";
import type { V2FieldErrors } from "./utils/getV2ErrorMessage";
import { handleV2Result, type V2FlowResult, type V2ResultOperation } from "./utils/handleV2Result";

type V2SignUpFlowProps = Omit<Extract<AuthFlowProps, { version: "v2"; action: "signUp" }>, "version" | "action">;
type AttributeValues = Record<string, string>;

function getThrownErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "An unexpected sign-up error occurred.";
}

function getAttributeFields(state: AttributesRequiredStateV2): AttributeField[] {
    return state.attributes.map((attribute) => ({
        name: attribute.attributeId,
        label: attribute.label || attribute.attributeId,
        required: attribute.required === true,
        inputType: attribute.inputType === "password" ? "password" : "text",
        pattern: attribute.regex,
    }));
}

function buildAttributes(values: Readonly<AttributeValues>): UserAccountAttributes {
    const attributes: UserAccountAttributes = {};
    for (const [name, value] of Object.entries(values)) {
        if (value) {
            attributes[name] = value;
        }
    }
    return attributes;
}

export function startV2SignUp(app: AuthFlowProps["app"], credentials: InitialCredentials) {
    return app.signUpV2({
        username: credentials.username,
    });
}

export function V2SignUpFlow({ initialResult, onCancel, onCompleted }: V2SignUpFlowProps) {
    const handledInitialResult = useRef(false);
    const onCompletedRef = useRef(onCompleted);
    const [attributeValues, setAttributeValues] = useState<AttributeValues>({});
    const [code, setCode] = useState("");
    const [error, setError] = useState("");
    const [fieldErrors, setFieldErrors] = useState<V2FieldErrors>({});
    const [loading, setLoading] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [authMethodBusy, setAuthMethodBusy] = useState(false);
    const [resendCountdown, setResendCountdown] = useState(0);
    const [signUpState, setSignUpState] = useState<AuthFlowStateBase | null>(null);

    const complete = useCallback((state: CompletedStateV2, account?: CustomAuthAccountData) => {
        setSignUpState(state);
        setCode("");
        setAttributeValues({});
        setFieldErrors({});
        setResendCountdown(0);
        onCompletedRef.current(account);
    }, []);

    const handleResult = useCallback(async function processResult(
        result: V2FlowResult,
        operation?: V2ResultOperation,
    ): Promise<void> {
        await handleV2Result(result, {
            flow: "signUp",
            setState: setSignUpState,
            setError,
            setFieldErrors,
            clearInputs: () => {
                setCode("");
                setAttributeValues({});
            },
            startResendCountdown: () => setResendCountdown(30),
            stopResendCountdown: () => setResendCountdown(0),
            complete,
            continueSignIn: async (state) => {
                setSignUpState(state);
                await processResult(await state.signIn(), { type: "submit", state });
            },
        }, operation);
    }, [complete]);

    useEffect(() => {
        onCompletedRef.current = onCompleted;
    }, [onCompleted]);

    useEffect(() => {
        if (handledInitialResult.current) {
            return;
        }

        handledInitialResult.current = true;
        setAttributeValues({});
        setCode("");
        setError("");
        setFieldErrors({});
        setSignUpState(null);
        setResendCountdown(0);
        setLoading(true);

        void handleResult(initialResult)
            .catch((caughtError: unknown) => setError(getThrownErrorMessage(caughtError)))
            .finally(() => setLoading(false));
    }, [handleResult, initialResult]);

    useEffect(() => {
        if (resendCountdown <= 0) {
            return;
        }

        const timer = window.setInterval(() => {
            setResendCountdown((current) => Math.max(0, current - 1));
        }, 1000);

        return () => window.clearInterval(timer);
    }, [resendCountdown]);

    const handleCancel = () => {
        setCode("");
        setAttributeValues({});
        setFieldErrors({});
        onCancel();
    };

    const continueSignIn = async (continuationState: SignInContinuationStateV2) => {
        setSignUpState(continuationState);
        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await continuationState.signIn();
            await handleResult(result, { type: "submit", state: continuationState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleCodeSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (
            !(signUpState instanceof CodeRequiredStateV2) &&
            !(signUpState instanceof ExistingAccountCodeRequiredStateV2)
        ) {
            setError("Restart sign-up before submitting a verification code.");
            return;
        }

        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await signUpState.submitCode(code);
            await handleResult(result, { type: "submitCode", state: signUpState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleResendCode = async (event: FormEvent) => {
        event.preventDefault();
        if (
            !(signUpState instanceof CodeRequiredStateV2) &&
            !(signUpState instanceof ExistingAccountCodeRequiredStateV2)
        ) {
            setError("Restart sign-up before requesting another code.");
            return;
        }

        setError("");
        setFieldErrors({});
        setResendLoading(true);
        try {
            const result = await signUpState.resendCode();
            await handleResult(result, { type: "resend", state: signUpState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setResendLoading(false);
        }
    };

    const handleAttributesSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!(signUpState instanceof AttributesRequiredStateV2)) {
            setError("Restart sign-up before submitting attributes.");
            return;
        }

        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await signUpState.submitAttributes(buildAttributes(attributeValues));
            await handleResult(result, { type: "submitAttributes", state: signUpState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handlePasswordSubmit = async (password: string) => {
        if (
            !(signUpState instanceof PasswordRequiredStateV2) &&
            !(signUpState instanceof ExistingAccountPasswordRequiredStateV2)
        ) {
            setError("Restart sign-up before submitting a password.");
            return;
        }

        setError("");
        setFieldErrors({});
        setLoading(true);
        try {
            const result = await signUpState.submitPassword(password);
            await handleResult(result, { type: "submit", state: signUpState });
        } catch (caughtError) {
            setError(getThrownErrorMessage(caughtError));
        } finally {
            setLoading(false);
        }
    };

    const handleAttributeChange = (name: string, value: string) => {
        setAttributeValues((current) => ({ ...current, [name]: value }));
        clearFieldError(name);
    };

    const clearFieldError = (name: string) => {
        const normalizedName = name.toLowerCase();
        setFieldErrors((current) => {
            if (!current[normalizedName]) {
                return current;
            }

            const next = { ...current };
            delete next[normalizedName];
            return next;
        });
    };

    let content;
    if (
        signUpState instanceof CodeRequiredStateV2 ||
        signUpState instanceof ExistingAccountCodeRequiredStateV2
    ) {
        content = (
            <CodeForm
                onSubmit={handleCodeSubmit}
                code={code}
                setCode={setCode}
                loading={loading}
                onResendCode={handleResendCode}
                resendCountdown={resendCountdown}
                resendLoading={resendLoading}
                sentTo={signUpState.sentTo}
                channel={signUpState.channel}
                codeLength={signUpState.codeLength}
                showDeliveryHint
                noValidate
            />
        );
    } else if (
        signUpState instanceof PasswordRequiredStateV2 ||
        signUpState instanceof ExistingAccountPasswordRequiredStateV2
    ) {
        const isExistingAccount = signUpState instanceof ExistingAccountPasswordRequiredStateV2;
        const passwordAttribute = signUpState instanceof PasswordRequiredStateV2
            ? signUpState.requestedPasswordAttribute
            : undefined;
        content = (
            <PasswordForm
                onSubmit={handlePasswordSubmit}
                passwordLabel={passwordAttribute?.label || "Password"}
                autoComplete={isExistingAccount ? "current-password" : "new-password"}
                passwordPattern={passwordAttribute?.regex}
                passwordError={fieldErrors.password}
                onPasswordChange={() => clearFieldError("password")}
                submitButtonText={isExistingAccount ? "Sign In" : "Submit Password"}
                submitButtonLoadingText={isExistingAccount ? "Signing in..." : "Submitting..."}
                loading={loading}
                noValidate
            >
                <p className="auth-helper-text">
                    {isExistingAccount
                        ? "An account already exists. Enter its password to sign in."
                        : "Choose the password for your new account. Profile attributes are collected separately when required."}
                </p>
            </PasswordForm>
        );
    } else if (signUpState instanceof AttributesRequiredStateV2) {
        content = (
            <DynamicAttributesForm
                fields={getAttributeFields(signUpState)}
                values={attributeValues}
                fieldErrors={fieldErrors}
                onChange={handleAttributeChange}
                onSubmit={handleAttributesSubmit}
                loading={loading}
                noValidate
            />
        );
    } else if (
        signUpState instanceof AuthMethodSelectionRequiredStateV2 ||
        signUpState instanceof MFAVerificationRequiredStateV2 ||
        signUpState instanceof AuthMethodRegistrationRequiredStateV2 ||
        signUpState instanceof AuthMethodVerificationRequiredStateV2
    ) {
        content = (
            <V2AuthMethodFlow
                flow="signUp"
                state={signUpState}
                onStateChange={setSignUpState}
                onCompleted={complete}
                onSignInContinuation={continueSignIn}
                onErrorChange={setError}
                onBusyChange={setAuthMethodBusy}
            />
        );
    } else if (signUpState instanceof SignInContinuationStateV2) {
        content = loading ? (
            <p>Completing sign-in...</p>
        ) : (
            <button type="button" className="auth-button" onClick={() => void continueSignIn(signUpState)}>
                Retry sign-in
            </button>
        );
    } else if (signUpState instanceof CompletedStateV2) {
        content = <div className="auth-signed-in-message">Authentication completed.</div>;
    } else {
        content = loading ? <p>Starting sign-up...</p> : null;
    }

    return (
        <AuthStepLayout title="V2 Sign Up" error={error} busy={loading || resendLoading || authMethodBusy} onCancel={handleCancel}>
            {signUpState instanceof ExistingAccountCodeRequiredStateV2 && (
                <p className="auth-helper-text">
                    This account already exists. Verify its email code to sign in.
                </p>
            )}
            {content}
        </AuthStepLayout>
    );
}

export default V2SignUpFlow;

-- Buat akun Owner untuk POS Toko Qorsya
-- Username: owner
-- Jalankan: supabase db query --remote --yes --file scripts/create-owner.sql

DO $$
DECLARE
  v_owner_id uuid;
  v_username text := 'owner';
  v_email    text := 'owner@users.qorsya.invalid';
  v_password text := '<SET-A-STRONG-PASSWORD>';
  v_hash     text;
BEGIN
  IF v_password = '<SET-A-STRONG-PASSWORD>' THEN
    RAISE EXCEPTION 'Set a strong password before running this script';
  END IF;

  v_hash := crypt(v_password, gen_salt('bf'));

  -- Cek apakah sudah ada
  SELECT id INTO v_owner_id FROM auth.users WHERE email = v_email;

  IF v_owner_id IS NULL THEN
    v_owner_id := gen_random_uuid();
    INSERT INTO auth.users (
      id, instance_id, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      aud, role, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      v_owner_id,
      '00000000-0000-0000-0000-000000000000',
      v_email,
      v_hash,
      now(),
      jsonb_build_object(
        'provider', 'email',
        'providers', ARRAY['email'],
        'role', 'owner',
        'username', v_username,
        'owner_id', v_owner_id::text
      ),
      '{}'::jsonb,
      'authenticated', 'authenticated',
      now(), now(), '', '', '', ''
    );
    RAISE NOTICE 'Auth user baru dibuat: %', v_owner_id;
  ELSE
    -- Update password dan metadata
    UPDATE auth.users SET
      encrypted_password = v_hash,
      raw_app_meta_data = jsonb_build_object(
        'provider', 'email',
        'providers', ARRAY['email'],
        'role', 'owner',
        'username', v_username,
        'owner_id', v_owner_id::text
      ),
      updated_at = now()
    WHERE id = v_owner_id;
    RAISE NOTICE 'Auth user diperbarui: %', v_owner_id;
  END IF;

  -- Insert / update store_users
  INSERT INTO public.store_users (
    auth_user_id, owner_id, username, username_normalized,
    auth_email, role, is_active, created_at
  ) VALUES (
    v_owner_id, v_owner_id,
    v_username, v_username,
    v_email, 'owner', true, now()
  )
  ON CONFLICT (auth_user_id) DO UPDATE SET
    is_active = true,
    role      = 'owner',
    owner_id  = v_owner_id;

  RAISE NOTICE 'Selesai. Owner ID: %, Username: %', v_owner_id, v_username;
END;
$$;

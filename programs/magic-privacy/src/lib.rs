use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{
    access_control::structs::Member,
    anchor::{commit, delegate, ephemeral},
    consts::PERMISSION_PROGRAM_ID,
};

declare_id!("BMXC2hzvq8ioyBeRqSs1ruBf7ZcEV5j1M2r1anzcS1oQ");

pub const COUNTER_SEED: &[u8] = b"counter";

#[ephemeral]
#[program]
pub mod magic_privacy {
    use ephemeral_rollups_sdk::{
        access_control::instructions::CreatePermissionCpiBuilder,
        access_control::structs::MembersArgs,
        cpi::DelegateConfig,
        ephem::{commit_accounts, commit_and_undelegate_accounts},
    };

    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let counter = &mut ctx.accounts.counter;
        counter.value = 0;
        msg!("PDA {} count: {}", counter.key(), counter.value);
        Ok(())
    }

    pub fn increment(ctx: Context<Increment>) -> Result<()> {
        let counter = &mut ctx.accounts.counter;
        counter.value = counter.value.checked_add(1).unwrap();
        msg!("PDA {} count: {}", counter.key(), counter.value);
        Ok(())
    }

    pub fn delegate(ctx: Context<DelegateInput>) -> Result<()> {
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &[COUNTER_SEED],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|acc| acc.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    pub fn commit(ctx: Context<IncrementAndCommit>) -> Result<()> {
        commit_accounts(
            &ctx.accounts.payer,
            vec![&ctx.accounts.counter.to_account_info()],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;

        Ok(())
    }

    pub fn undelegate(ctx: Context<IncrementAndCommit>) -> Result<()> {
        commit_and_undelegate_accounts(
            &ctx.accounts.payer,
            vec![&ctx.accounts.counter.to_account_info()],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;

        Ok(())
    }

    pub fn increment_and_commit(ctx: Context<IncrementAndCommit>) -> Result<()> {
        let counter = &mut ctx.accounts.counter;
        counter.value += 1;
        msg!("PDA {} count: {}", counter.key(), counter.value);
        counter.exit(&crate::ID)?;
        commit_accounts(
            &ctx.accounts.payer,
            vec![&ctx.accounts.counter.to_account_info()],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;
        Ok(())
    }

    pub fn create_permission(
        ctx: Context<CreatePermission>,
        members: Option<Vec<Member>>,
    ) -> Result<()> {
        let CreatePermission {
            permissioned_account,
            permission,
            payer,
            permission_program,
            system_program,
        } = ctx.accounts;

        let (_, bump) = Pubkey::find_program_address(&[COUNTER_SEED], &crate::ID);
        let bump_arr = [bump];
        // signer_seeds: &[&[&[u8]]] — one entry per PDA signer; counter PDA seeds = [COUNTER_SEED, bump]
        let seeds: &[&[u8]] = &[COUNTER_SEED, bump_arr.as_slice()];

        CreatePermissionCpiBuilder::new(&permission_program.to_account_info())
            .permissioned_account(&permissioned_account.to_account_info())
            .permission(&permission.to_account_info())
            .payer(&payer.to_account_info())
            .system_program(&system_program.to_account_info())
            .args(MembersArgs { members })
            .invoke_signed(&[seeds])?;

        Ok(())
    }
}

#[account]
pub struct Counter {
    pub value: u64,
}

#[derive(Accounts)]
pub struct CreatePermission<'info> {
    /// CHECK: PDA passed by client; validated by permission program as authority
    pub permissioned_account: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: Permission program ID checked below
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[commit]
#[derive(Accounts)]
pub struct IncrementAndCommit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut,seeds=[COUNTER_SEED],bump)]
    pub counter: Account<'info, Counter>,
}

#[derive(Accounts)]
pub struct Increment<'info> {
    #[account(mut, seeds = [COUNTER_SEED], bump)]
    pub counter: Account<'info, Counter>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateInput<'info> {
    pub payer: Signer<'info>,
    /// CHECK: PDA is validated by the delegate CPI; seeds/ownership are enforced by ephemeral_rollups_sdk.
    #[account(mut, del)]
    pub pda: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init_if_needed, payer = payer, space = 8 + 8, seeds = [COUNTER_SEED], bump)]
    pub counter: Account<'info, Counter>,
    pub system_program: Program<'info, System>,
}
